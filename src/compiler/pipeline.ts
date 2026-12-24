import { checkBudget, POLICY, BudgetError } from "./limits.js";
import {
  COMPILER_NAME,
  COMPILER_VERSION,
  IMPLEMENTATION_ORIGIN,
  IR_VERSION,
  PACKAGE_SCHEMA,
  SCHEMA_VERSION,
  TASK_CONTRACT,
  type ChangeRecord,
  type DependencyObject,
  type ExecutionPackage,
} from "../objects/types.js";
import { canonicalHash, sha256Hex } from "../canonical/jcs.js";
import type { SchemaRegistry } from "../schema/validator.js";
import { assertTransition, packageHash, semanticEvaluation, structuralChecks } from "../verification/validate.js";
import { baselinePrompt, compileModelPrompts } from "./codegen/render.js";
import { getModelProfile } from "./codegen/model-profiles.js";
import { buildGraph, decompose, eliminateRedundancy, GraphConstructionError, inferDependencies } from "./decomposition/decompose.js";
import { classifyCapabilities, compartmentalizeContext, generateOutputContracts, optimizeTokenBudget } from "./optimization/passes.js";
import { normalizeInput, segmentUnits } from "./parsing/segment.js";
import { classifyConstraints, detectAmbiguity, extractContexts, extractEntities, extractIntents, identifyRequirements, pad } from "./semantic/analyze.js";
import { CompilerState, OPTIMIZATION_PROFILES, type OptimizationProfileName } from "./state.js";

export interface TaskOverride {
  task_id: string;
  objective?: string;
  instructions?: string[];
  dependencies?: string[];
}

export interface CompileRequest {
  text: string;
  optimization_profile?: OptimizationProfileName;
  model_profile?: string;
  overrides?: TaskOverride[];
  semantic_provider?: string;
  segments?: string[];
}

export interface CompileLimits {
  maxQueryChars: number;
  maxUnits: number;
  maxTasks: number;
}

export const DEFAULT_LIMITS: CompileLimits = { maxQueryChars: 32768, maxUnits: 400, maxTasks: 200 };

export class CompilationError extends Error {
  records: CompilerState["records"] = [];
  constructor(readonly code: string, message: string, readonly details: unknown = null) {
    super(message);
    this.name = "CompilationError";
  }
}

export const INTEGRATION_CONTRACTS = {
  aegismesh_types_contract: "aegismesh.types/provisional-0",
  workforce_graph_contract: "aegismesh.workforce.task-graph/provisional-0",
  core_submission_contract: "aegismesh.core.workload-proposal/provisional-0",
  ai_router_contract: "ai-router.capability-request/provisional-0",
  mcp_protocol_version: "2026-07-28",
};

export function queryIdFor(text: string): string {
  return `query-${sha256Hex(text).slice(0, 16)}`;
}

function applyOverrides(state: CompilerState, overrides: TaskOverride[]): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const known = new Set(state.tasks.map((task) => task.task_id));
  // Rebuild every task, including descendants of both removed and newly added edges.
  for (const task of state.tasks) task.validation_status = "pending";
  changes.push({op: "validation_reset", subject_id: "graph", detail: "Revalidate all " + known.size + " tasks before sealing"});
  for (const override of overrides) {
    const task = state.tasks.find((t) => t.task_id === override.task_id);
    if (!task) throw new CompilationError("unknown_task", `override references unknown task ${override.task_id}`, { task_id: override.task_id });
    const provenance = state.addProvenance("user_edit", "user_edit", [task.task_id], [], `fields edited: ${Object.keys(override).filter((k) => k !== "task_id").join(", ")}`);
    task.provenance.push(provenance);
    task.validation_status = "pending";
    if (override.objective !== undefined) {
      task.objective = override.objective;
      changes.push({ op: "objective_edited", subject_id: task.task_id, detail: "user edit; validation reset to pending" });
    }
    if (override.instructions !== undefined) {
      task.instructions = [...override.instructions];
      changes.push({ op: "instructions_edited", subject_id: task.task_id, detail: `${override.instructions.length} instruction(s); validation reset to pending` });
    }
    if (override.dependencies !== undefined) {
      for (const dependency of override.dependencies) if (!known.has(dependency)) throw new CompilationError("dangling_dependency", `override dependency ${dependency} does not exist`, { task_id: task.task_id, dependency });
      state.dependencies = state.dependencies.filter((dep) => dep.to_task_id !== task.task_id);
      for (const from of override.dependencies) state.dependencies.push({ schema_version: SCHEMA_VERSION, dependency_id: "", from_task_id: from, to_task_id: task.task_id, kind: "user_edit", evidence: "dependency set by user edit" } as DependencyObject);
      changes.push({ op: "dependencies_edited", subject_id: task.task_id, detail: override.dependencies.join(",") || "none" });
    }
  }
  if (overrides.some((o) => o.dependencies !== undefined)) {
    try {
      buildGraph(state);
    } catch (error) {
      if (error instanceof GraphConstructionError) throw new CompilationError("dependency_cycle", "edited dependencies are invalid", error.detail);
      throw error;
    }
  }
  return changes;
}

export function compileQuery(request: CompileRequest, registry: SchemaRegistry | null, limits: CompileLimits = DEFAULT_LIMITS): ExecutionPackage {
  return compile(request, registry, limits, false);
}

// Offline ablation only. Never selectable through the API or model profile.
export function decompositionControl(request: CompileRequest, registry: SchemaRegistry): ExecutionPackage {
  return compile({...request, optimization_profile:"balanced"}, registry, DEFAULT_LIMITS, true);
}

function compile(request: CompileRequest, registry: SchemaRegistry | null, limits: CompileLimits, control: boolean): ExecutionPackage {
  if (typeof request.text !== "string" || request.text.trim() === "") throw new CompilationError("empty_query", "query text is empty");
  if (request.text.length > limits.maxQueryChars) throw new CompilationError("query_too_large", `query exceeds ${limits.maxQueryChars} characters`, { limit: limits.maxQueryChars });
  checkBudget(request, POLICY.inputBytes, 16384);
  const profileName = request.optimization_profile ?? "balanced";
  const profile = control ? { ...OPTIMIZATION_PROFILES.balanced, include_all_context:true,
    max_prompt_tokens:Number.MAX_SAFE_INTEGER, transitive_reduction:false, benchmark_control:true }
    : OPTIMIZATION_PROFILES[profileName];
  if (!Object.hasOwn(OPTIMIZATION_PROFILES, profileName) || !profile) throw new CompilationError("unknown_profile", `unknown optimization profile ${profileName}`);
  const modelProfileName = request.model_profile ?? "claude";
  try {
    getModelProfile(modelProfileName);
  } catch {
    throw new CompilationError("unknown_model_profile", `unknown model profile ${modelProfileName}`);
  }
  const rawSha = sha256Hex(request.text);
  const queryId = queryIdFor(request.text);
  const normalization = normalizeInput(request.text);
  const state = new CompilerState(queryId, rawSha, normalization.text, profile, modelProfileName);
  state.redactions = normalization.redactions;
  const queryProvenance = state.addProvenance("user_input", "input_normalization", [], [{ start: 0, end: normalization.text.length }], "normalized user query");
  let sequence = 0;
  const run = (pass: string, body: () => ChangeRecord[]) => {
    const input = canonicalHash(state.snapshot());
    let changes: ChangeRecord[];
    try {
      changes = body();
      if (state.dependencies.length > POLICY.edges) throw new BudgetError("graph edges");
      checkBudget(state.snapshot(), POLICY.outputBytes);
    } catch (error) {
      if (error instanceof BudgetError) throw error;
      state.records.push({ schema_version: SCHEMA_VERSION, record_id: `opt-${pad(++sequence, 2)}`, pass, sequence, profile: profile.name, input_sha256: input, output_sha256: canonicalHash(state.snapshot()), changes: [{ op: "error", subject_id: pass, detail: error instanceof Error ? error.message : String(error) }], status: "failed" });
      if (error instanceof CompilationError) error.records = [...state.records];
      throw error;
    }
    const output = canonicalHash(state.snapshot());
    const warning = changes.some((change) => /check_failed|package_invalid|exceeded|contradiction|injection|embedded_command|merge_skipped/.test(change.op));
    state.records.push({ schema_version: SCHEMA_VERSION, record_id: `opt-${pad(++sequence, 2)}`, pass, sequence, profile: profile.name, input_sha256: input, output_sha256: output, changes, status: warning ? "warning" : input === output ? "no_change" : "applied" });
  };
  run("input_normalization", () => {
    try {
      if (request.segments && request.segments.length > 0) {
        if (request.segments.length > limits.maxUnits) throw new CompilationError("too_many_segments", `provider returned more than ${limits.maxUnits} segments`, { limit: limits.maxUnits });
        let cursor = 0;
        state.units = request.segments.map((segment, index) => {
          const text = normalizeInput(segment).text;
          const start = state.normalized.indexOf(text, cursor);
          if (text === "" || start < 0) throw new CompilationError("provider_output_rejected", "provider segment is not a verbatim, in-order substring of the normalized query", { index });
          if (state.normalized.slice(cursor, start).trim()) throw new CompilationError("provider_output_rejected", "provider skipped source material", { index });
          cursor = start + text.length;
          return { index, text, span: { start, end: start + text.length }, form: "sentence" as const };
        });
        if (state.normalized.slice(cursor).trim()) throw new CompilationError("provider_output_rejected", "provider omitted trailing source material");
        return [...normalization.changes, { op: "segmented_by_provider", subject_id: "query", detail: `${state.units.length} verbatim provider segments accepted` }];
      }
      state.units = segmentUnits(state.normalized, limits.maxUnits);
    } catch (error) {
      if (error instanceof CompilationError) throw error;
      throw new CompilationError("too_many_segments", error instanceof Error ? error.message : "segment limit exceeded", { limit: limits.maxUnits });
    }
    return [...normalization.changes, { op: "segmented", subject_id: "query", detail: `${state.units.length} units` }];
  });
  run("intent_extraction", () => extractIntents(state));
  run("entity_identification", () => extractEntities(state));
  run("context_extraction", () => extractContexts(state));
  run("requirement_identification", () => identifyRequirements(state));
  run("constraint_classification", () => classifyConstraints(state));
  run("ambiguity_detection", () => detectAmbiguity(state));
  run("atomic_decomposition", () => {
    const changes = decompose(state);
    if (state.tasks.length > Math.min(POLICY.tasks, limits.maxTasks)) throw new CompilationError("too_many_tasks", `decomposition produced ${state.tasks.length} tasks; limit is ${limits.maxTasks}`, { limit: limits.maxTasks });
    return changes;
  });
  run("dependency_inference", () => inferDependencies(state));
  run("dependency_graph_construction", () => buildGraph(state));
  run("redundancy_elimination", () => control ? [] : eliminateRedundancy(state));
  if (request.overrides && request.overrides.length > 0) run("user_edit", () => applyOverrides(state, request.overrides!));
  run("context_compartmentalization", () => compartmentalizeContext(state));
  run("capability_classification", () => classifyCapabilities(state));
  run("token_budget_optimization", () => optimizeTokenBudget(state));
  run("output_contract_generation", () => generateOutputContracts(state));
  const assemble = (): ExecutionPackage => ({
    schema_version: SCHEMA_VERSION,
    package_schema: PACKAGE_SCHEMA,
    package_id: `pkg-${sha256Hex(canonicalHash({ rawSha, profile: control ? "decomposition-control" : profile.name, model: modelProfileName, overrides: request.overrides ?? [] })).slice(0, 16)}`,
    state: "draft",
    query_id: queryId,
    query_sha256: rawSha,
    compiler: { name: COMPILER_NAME, version: COMPILER_VERSION, origin: IMPLEMENTATION_ORIGIN, optimization_profile: profile.name, model_profile: modelProfileName, semantic_provider: request.semantic_provider ?? "deterministic" },
    ir: {
      ir_version: IR_VERSION,
      query: { schema_version: SCHEMA_VERSION, query_id: queryId, raw_sha256: rawSha, normalized_text: state.normalized, normalized_sha256: sha256Hex(state.normalized), redactions: state.redactions.reduce((sum, r) => sum + r.count, 0), char_count: request.text.length, provenance: [queryProvenance] },
      intents: state.intents,
      entities: state.entities,
      contexts: state.contexts,
      requirements: state.requirements,
      constraints: state.constraints,
      ambiguities: state.ambiguities,
    },
    tasks: state.tasks,
    dependency_graph: { nodes: state.tasks.map((t) => t.task_id), edges: state.dependencies },
    topological_order: state.topologicalOrder,
    parallel_groups: state.parallelGroups,
    compiled_prompts: state.prompts,
    capability_requirements: state.capabilities,
    resource_estimates: state.estimates,
    validation: state.validation,
    semantic_evaluation: semanticEvaluation({ ir: { requirements: state.requirements, constraints: state.constraints, contexts: state.contexts, ambiguities: state.ambiguities }, tasks: state.tasks, compiled_prompts: state.prompts } as unknown as ExecutionPackage, profile.include_all_context),
    optimization_records: state.records,
    unresolved_assumptions: state.ambiguities.map((a) => `${a.ambiguity_id} [${a.kind}/${a.resolution}]: ${a.assumption}`),
    provenance: state.provenance,
    baseline_prompt: baselinePrompt(state.normalized),
    integration: { task_contract: TASK_CONTRACT, ...INTEGRATION_CONTRACTS, provisional: true, authority: "proposed_workload", requires_downstream_authorization: true },
    integrity: { canonicalization: "RFC8785", hash_algorithm: "SHA-256", hash_scope: "package with integrity.package_sha256 omitted", package_sha256: "" },
  });
  run("structural_validation", () => {
    const draft = assemble();
    const results = structuralChecks({ ...draft, compiled_prompts: [] }, registry).filter((r) => r.check !== "compiled_prompt_per_task");
    return results.map((r) => ({ op: `check_${r.status}`, subject_id: r.check, detail: r.message }));
  });
  run("semantic_coverage_evaluation", () => {
    const evaluation = semanticEvaluation(assemble(), profile.include_all_context);
    return [
      { op: "requirement_coverage", subject_id: "ir", detail: String(evaluation.requirement_coverage) },
      { op: "atomicity", subject_id: "tasks", detail: String(evaluation.atomicity) },
      { op: "ambiguities", subject_id: "ir", detail: String(evaluation.ambiguity_count) },
    ];
  });
  run("model_specific_compilation", () => compileModelPrompts(state));
  let pkg = assemble();
  run("execution_package_construction", () => {
    pkg = assemble();
    const checks = structuralChecks(pkg, registry);
    checks.forEach((check, i) => (check.validation_id = `val-${pad(i + 1)}`));
    pkg.semantic_evaluation = semanticEvaluation(pkg, profile.include_all_context);
    if (registry) {
      const probe = { ...pkg, validation: checks, integrity: { ...pkg.integrity, package_sha256: "0".repeat(64) } };
      const errors = registry.validate("https://aqc.local/schemas/execution-package.schema.json", probe);
      checks.push({ schema_version: SCHEMA_VERSION, validation_id: `val-${pad(checks.length + 1)}`, check: "package_schema_validation", kind: "schema", status: errors.length === 0 ? "passed" : "failed", subject_ids: errors.slice(0, 10).map((e) => `${e.path} ${e.message}`), message: errors.length === 0 ? "execution package validates against execution-package.schema.json" : `${errors.length} package schema error(s)` });
    }
    const failed = checks.filter((c) => c.status === "failed");
    for (const task of pkg.tasks) task.validation_status = failed.length === 0 ? "valid" : "invalid";
    const target = failed.length === 0 ? "validated" : "invalid";
    assertTransition(pkg.state, target);
    pkg.state = target;
    pkg.validation = checks;
    return [{ op: `package_${target}`, subject_id: pkg.package_id, detail: `${checks.length - failed.length}/${checks.length} checks passed` }];
  });
  pkg.optimization_records = state.records;
  if (pkg.state === "validated") {
    assertTransition("validated", "sealed");
    pkg.state = "sealed";
  }
  pkg.integrity.package_sha256 = packageHash(pkg);
  checkBudget(pkg, POLICY.outputBytes);
  return pkg;
}

export function verifyPackageIntegrity(pkg: ExecutionPackage): boolean {
  return pkg.integrity.package_sha256 === packageHash(pkg);
}
