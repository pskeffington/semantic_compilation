import { SCHEMA_VERSION, type ExecutionPackage, type SemanticEvaluation, type ValidationRecord } from "../objects/types.js";
import { canonicalHash, canonicalize, parseStrictJson } from "../canonical/jcs.js";
import { encodeData } from "../compiler/codegen/render.js";
import { significantTerms } from "../compiler/parsing/lexicon.js";
import { isActionStart } from "../compiler/semantic/analyze.js";
import { evaluateSourceCoverage } from "../compiler/semantic/coverage.js";
import { splitClauses } from "../compiler/parsing/segment.js";
import type { SchemaRegistry } from "../schema/validator.js";
import { layeredTopologicalSort, layersArePartition, orderRespectsEdges, type Edge } from "./kernel.js";

export type PackageState = ExecutionPackage["state"];

const TRANSITIONS: Record<PackageState, PackageState[]> = {
  draft: ["validated", "invalid"],
  validated: ["sealed", "invalid"],
  sealed: ["draft"],
  invalid: ["draft"],
};

export function assertTransition(from: PackageState, to: PackageState): void {
  if (!TRANSITIONS[from].includes(to)) throw new Error(`invalid package state transition ${from} -> ${to}`);
}

export function canTransition(from: PackageState, to: PackageState): boolean {
  return TRANSITIONS[from].includes(to);
}

export const TASK_STATUS_TRANSITIONS: Record<string, string[]> = { pending: ["valid", "invalid"], valid: ["pending"], invalid: ["pending"] };

export function packageHash(pkg: ExecutionPackage): string {
  const { integrity, ...rest } = pkg;
  const { package_sha256: _omitted, ...integrityRest } = integrity;
  return canonicalHash({ ...rest, integrity: integrityRest });
}

export function collectIds(pkg: ExecutionPackage): string[] {
  const ir = pkg.ir;
  return [
    ir.query.query_id,
    ...ir.intents.map((o) => o.intent_id),
    ...ir.entities.map((o) => o.entity_id),
    ...ir.contexts.map((o) => o.context_id),
    ...ir.requirements.map((o) => o.requirement_id),
    ...ir.constraints.map((o) => o.constraint_id),
    ...ir.ambiguities.map((o) => o.ambiguity_id),
    ...pkg.tasks.map((o) => o.task_id),
    ...pkg.dependency_graph.edges.map((o) => o.dependency_id),
    ...pkg.capability_requirements.map((o) => o.capability_id),
    ...pkg.resource_estimates.map((o) => o.estimate_id),
    ...pkg.compiled_prompts.map((o) => o.compiled_id),
    ...pkg.provenance.map((o) => o.provenance_id),
    ...pkg.optimization_records.map((o) => o.record_id),
  ];
}

export function structuralChecks(pkg: ExecutionPackage, registry: SchemaRegistry | null): ValidationRecord[] {
  const records: ValidationRecord[] = [];
  const record = (check: string, kind: ValidationRecord["kind"], passed: boolean, subjects: string[], message: string, warning = false) =>
    records.push({ schema_version: SCHEMA_VERSION, validation_id: "", check, kind, status: passed ? "passed" : warning ? "warning" : "failed", subject_ids: subjects, message });
  const blocked = pkg.ir.ambiguities.filter(a => a.resolution === "unresolved").map(a => a.ambiguity_id);
  record("resolved_requirements", "structural", blocked.length === 0, blocked,
    blocked.length ? "Resolve ambiguities before sealing" : "No unresolved ambiguities");
  record("schema_registry_present", "schema", registry !== null, [], "A schema registry is required for validation");
  const badBindings = pkg.tasks.filter(task => {
    const expected = [
      ...task.dependencies.map(id => "task:" + id),
      ...task.source_requirement_ids.map(id => "requirement:" + id),
      ...task.context_refs.map(id => "context:" + id),
    ];
    const actual = task.inputs.map(i => i.source).filter(source => !source.startsWith("user:"));
    return task.query_id !== pkg.query_id || canonicalize(expected.sort()) !== canonicalize(actual.sort());
  }).map(t => t.task_id);
  record("input_bindings", "structural", !badBindings.length, badBindings, "Inputs must match producer, requirement and context references exactly");
  const text = pkg.ir.query.normalized_text;
  const boundary = (offset: number) => Number.isInteger(offset) && offset >= 0 && offset <= text.length &&
    !(offset > 0 && /[\uD800-\uDBFF]/.test(text[offset - 1]) && /[\uDC00-\uDFFF]/.test(text[offset] ?? ""));
  const owners = [...pkg.ir.requirements, ...pkg.ir.constraints, ...pkg.ir.entities, ...pkg.provenance];
  const spansOk = owners.every(o => o.spans.every(s => boundary(s.start) && boundary(s.end) && s.start < s.end)) &&
    pkg.ir.requirements.every(r => r.spans.length > 0);
  record("source_spans", "structural", spansOk, [], "Spans must fall on normalized UTF-16 character boundaries");
  const entities = new Set(pkg.ir.entities.map(e => e.entity_id));
  const refsOk = [...pkg.ir.requirements, ...pkg.ir.contexts].every(o =>
    o.query_id === pkg.query_id && o.entity_ids.every(id => entities.has(id))) &&
    pkg.ir.query.query_id === pkg.query_id && [...pkg.ir.intents, ...pkg.ir.constraints].every(c => c.query_id === pkg.query_id && c.requirement_ids.every(id => pkg.ir.requirements.some(r => r.requirement_id === id)));
  record("ir_references", "structural", refsOk, [], "IR owners and references must resolve in this query");
  const ids = collectIds(pkg);
  const seen = new Set<string>();
  const duplicates = ids.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  record("unique_identifiers", "structural", duplicates.length === 0, duplicates, duplicates.length === 0 ? `${ids.length} identifiers are unique` : `duplicate identifiers: ${duplicates.join(", ")}`);
  const taskIds = pkg.tasks.map((t) => t.task_id);
  const taskSet = new Set(taskIds);
  const edges = pkg.dependency_graph.edges.map((e) => [e.from_task_id, e.to_task_id] as Edge);
  const danglingTaskDeps = pkg.tasks.flatMap((t) => t.dependencies.filter((d) => !taskSet.has(d)).map((d) => `${t.task_id}->${d}`));
  const danglingEdges = edges.filter(([f, t]) => !taskSet.has(f) || !taskSet.has(t)).map(([f, t]) => `${f}->${t}`);
  const mismatched = pkg.tasks.filter((t) => canonicalize([...t.dependencies].sort()) !== canonicalize(edges.filter(([, to]) => to === t.task_id).map(([from]) => from).sort())).map((t) => t.task_id);
  const nodesMatch = canonicalize([...pkg.dependency_graph.nodes].sort()) === canonicalize([...taskIds].sort());
  record("dependency_references_valid", "structural", danglingTaskDeps.length + danglingEdges.length + mismatched.length === 0 && nodesMatch, [...danglingTaskDeps, ...danglingEdges, ...mismatched], danglingTaskDeps.length + danglingEdges.length + mismatched.length === 0 && nodesMatch ? "every dependency resolves and task dependency lists match graph edges" : "unresolved or inconsistent dependency references");
  const sorted = layeredTopologicalSort(taskIds, edges);
  record("dependency_graph_acyclic", "structural", sorted.ok, sorted.ok ? [] : [JSON.stringify(sorted.error)], sorted.ok ? "graph is a DAG" : `graph rejected: ${sorted.error.code}`);
  record("topological_order_valid", "structural", orderRespectsEdges(pkg.topological_order, edges) && pkg.topological_order.length === taskIds.length && canonicalize([...pkg.topological_order].sort()) === canonicalize([...taskIds].sort()), [], "topological order contains every task once and respects every edge");
  record("parallel_groups_valid", "structural", layersArePartition(taskIds, pkg.parallel_groups, edges) && sorted.ok && canonicalize(sorted.layers) === canonicalize(pkg.parallel_groups), [], "parallel groups partition tasks and respect dependency layering");
  const requirementIds = pkg.ir.requirements.map((r) => r.requirement_id);
  const mapped = new Set(pkg.tasks.flatMap((t) => t.source_requirement_ids));
  const unmapped = requirementIds.filter((id) => !mapped.has(id));
  const unknownSources = [...mapped].filter((id) => !requirementIds.includes(id));
  record("requirement_task_mapping_complete", "structural", unmapped.length === 0 && unknownSources.length === 0, [...unmapped, ...unknownSources], unmapped.length === 0 ? `all ${requirementIds.length} requirements map to tasks` : `unmapped requirements: ${unmapped.join(", ")}`);
  const coverageReport = evaluateSourceCoverage(pkg);
  record(
    "source_coverage_complete",
    "structural",
    coverageReport.mechanically_verified,
    [
      ...coverageReport.omitted_requirements,
      ...coverageReport.incomplete_objectives.map((o) => `${o.task_id}:${o.reason}`),
      ...coverageReport.unresolved_references,
    ],
    coverageReport.mechanically_verified
      ? `source-to-task coverage mechanically verified (${coverageReport.semantic_equivalence_status})`
      : "omitted requirements, incomplete objectives, or unresolved references detected",
  );
  const constraintIds = new Set(pkg.ir.constraints.map((c) => c.constraint_id));
  const unknownConstraintRefs = pkg.tasks.flatMap((t) => t.constraints.filter((c) => !constraintIds.has(c)).map((c) => `${t.task_id}:${c}`));
  const missing: string[] = [];
  for (const constraint of pkg.ir.constraints) {
    const applicable = constraint.scope === "global" ? pkg.tasks : pkg.tasks.filter((t) => t.source_requirement_ids.some((id) => constraint.requirement_ids.includes(id)));
    if (applicable.length === 0) missing.push(`${constraint.constraint_id}:no_applicable_task`);
    for (const task of applicable) if (!task.constraints.includes(constraint.constraint_id)) missing.push(`${constraint.constraint_id}:${task.task_id}`);
  }
  record("explicit_constraints_preserved", "structural", missing.length === 0 && unknownConstraintRefs.length === 0, [...missing, ...unknownConstraintRefs], missing.length === 0 ? `all ${constraintIds.size} constraints are attached to every applicable task` : "constraints missing from applicable tasks");
  const contextIds = new Set(pkg.ir.contexts.map((c) => c.context_id));
  const badContext = pkg.tasks.flatMap((t) => t.context_refs.filter((c) => !contextIds.has(c)).map((c) => `${t.task_id}:${c}`));
  record("context_references_valid", "structural", badContext.length === 0, badContext, "task context references resolve to shared context objects");
  const provenanceIds = new Set(pkg.provenance.map((p) => p.provenance_id));
  const referenced = [
    ...pkg.ir.query.provenance,
    ...pkg.ir.intents.flatMap((o) => o.provenance),
    ...pkg.ir.contexts.flatMap((o) => o.provenance),
    ...pkg.ir.requirements.flatMap((o) => o.provenance),
    ...pkg.ir.constraints.flatMap((o) => o.provenance),
    ...pkg.tasks.flatMap((o) => o.provenance),
  ];
  const badProvenance = referenced.filter((id) => !provenanceIds.has(id));
  record("provenance_references_valid", "structural", badProvenance.length === 0, badProvenance, "every object provenance reference resolves");
  const promptTasks = pkg.compiled_prompts.map((p) => p.task_id).sort();
  record("compiled_prompt_per_task", "structural", canonicalize(promptTasks) === canonicalize([...taskIds].sort()), [], "exactly one compiled prompt per task");
  const unknownEstimates = pkg.tasks.filter(t => {
    const estimates = pkg.resource_estimates.filter(e => e.task_id === t.task_id);
    return estimates.length !== 1 || canonicalize(estimates[0].estimate) !== canonicalize(t.resource_estimate);
  }).map(t => t.task_id);
  record("unknown_resources_remain_unknown", "structural", unknownEstimates.length === 0 && pkg.resource_estimates.length === pkg.tasks.length, unknownEstimates, "Each task must match one estimate, including explicit nulls");
  record("authority_is_proposal_only", "structural", pkg.integration.authority === "proposed_workload" && pkg.integration.requires_downstream_authorization === true, [], "package confers no execution authority");
  const roundTrip = canonicalize(parseStrictJson(canonicalize(pkg), { maxDepth: 64, maxBytes: 64 * 1024 * 1024 }));
  record("serialization_roundtrip", "structural", roundTrip === canonicalize(pkg), [], "RFC 8785 canonical form survives strict parse and re-serialization");
  if (registry) {
    const schemaChecks: [string, unknown, string][] = [
      ["https://aqc.local/schemas/query-object.schema.json", pkg.ir.query, pkg.ir.query.query_id],
      ...pkg.ir.entities.map((o) => ["https://aqc.local/schemas/entity-object.schema.json", o, o.entity_id] as [string, unknown, string]),
      ...pkg.ir.ambiguities.map((o) => ["https://aqc.local/schemas/ambiguity-object.schema.json", o, o.ambiguity_id] as [string, unknown, string]),
      ...pkg.ir.intents.map((o) => ["https://aqc.local/schemas/intent-object.schema.json", o, o.intent_id] as [string, unknown, string]),
      ...pkg.ir.contexts.map((o) => ["https://aqc.local/schemas/context-object.schema.json", o, o.context_id] as [string, unknown, string]),
      ...pkg.ir.requirements.map((o) => ["https://aqc.local/schemas/requirement-object.schema.json", o, o.requirement_id] as [string, unknown, string]),
      ...pkg.ir.constraints.map((o) => ["https://aqc.local/schemas/constraint-object.schema.json", o, o.constraint_id] as [string, unknown, string]),
      ...pkg.tasks.map((o) => ["https://aqc.local/schemas/atomic-task.schema.json", o, o.task_id] as [string, unknown, string]),
      ...pkg.dependency_graph.edges.map((o) => ["https://aqc.local/schemas/dependency-object.schema.json", o, o.dependency_id] as [string, unknown, string]),
      ...pkg.capability_requirements.map((o) => ["https://aqc.local/schemas/capability-requirement.schema.json", o, o.capability_id] as [string, unknown, string]),
      ...pkg.resource_estimates.map((o) => ["https://aqc.local/schemas/resource-estimate.schema.json", o, o.estimate_id] as [string, unknown, string]),
      ...pkg.compiled_prompts.map((o) => ["https://aqc.local/schemas/compiled-query.schema.json", o, o.compiled_id] as [string, unknown, string]),
      ...pkg.optimization_records.map((o) => ["https://aqc.local/schemas/optimization-record.schema.json", o, o.record_id] as [string, unknown, string]),
      ...pkg.provenance.map((o) => ["https://aqc.local/schemas/provenance-record.schema.json", o, o.provenance_id] as [string, unknown, string]),
    ];
    const failures: string[] = [];
    for (const [schemaId, value, subject] of schemaChecks) {
      const errors = registry.validate(schemaId, value);
      if (errors.length > 0) failures.push(`${subject}: ${errors.slice(0, 3).map((e) => `${e.path} ${e.message}`).join("; ")}`);
    }
    record("object_schema_validation", "schema", failures.length === 0, failures.slice(0, 20), failures.length === 0 ? `${schemaChecks.length} objects validate against JSON Schema 2020-12 contracts` : `${failures.length} object(s) failed schema validation`);
  }
  return records;
}

function actionVerbCount(objective: string): number {
  return splitClauses(objective, isActionStart).filter((clause) => isActionStart(clause)).length;
}

export function semanticEvaluation(pkg: ExecutionPackage, includeAllContext: boolean): SemanticEvaluation {
  const promptBy = new Map(pkg.compiled_prompts.map((p) => [p.task_id, p]));
  const coverage = pkg.ir.requirements.map((req) => ({ requirement_id: req.requirement_id, task_ids: pkg.tasks.filter((t) => t.source_requirement_ids.includes(req.requirement_id)).map((t) => t.task_id) }));
  const constraintMatrix = pkg.ir.constraints.map((constraint) => {
    const taskIds = pkg.tasks.filter((t) => t.constraints.includes(constraint.constraint_id)).map((t) => t.task_id);
    const verbatim = taskIds.length > 0 && taskIds.every((id) => {
      const prompt = promptBy.get(id);
      if (!prompt) return false;
      const rendered = encodeData(constraint.text);
      return prompt.user.includes(rendered);
    });
    return { constraint_id: constraint.constraint_id, task_ids: taskIds, verbatim_in_prompts: verbatim };
  });
  const atomic = pkg.tasks.filter((t) => actionVerbCount(t.objective) <= 1).length;
  let relevant = 0;
  let materialized = 0;
  for (const task of pkg.tasks) {
    const terms = new Set([...significantTerms(task.objective), ...task.source_requirement_ids.flatMap((id) => pkg.ir.requirements.find((r) => r.requirement_id === id)?.terms ?? [])]);
    for (const id of task.context_refs) {
      const context = pkg.ir.contexts.find((c) => c.context_id === id);
      if (!context || context.kind === "quarantined") continue;
      materialized++;
      if (context.terms.some((term) => terms.has(term)) || context.entity_ids.length > 0) relevant++;
    }
  }
  const ratio = (numerator: number, denominator: number) => (denominator === 0 ? 1 : Math.round((numerator / denominator) * 10000) / 10000);
  return {
    method: "lexical_heuristics_v1",
    evidence_class: "heuristic_empirical",
    requirement_coverage: ratio(coverage.filter((c) => c.task_ids.length > 0).length, coverage.length),
    constraint_preservation: ratio(constraintMatrix.filter((c) => c.verbatim_in_prompts).length, constraintMatrix.length),
    atomicity: ratio(atomic, pkg.tasks.length),
    context_relevance: ratio(relevant, materialized),
    context_policy: includeAllContext ? "include_all" : "relevance_filtered",
    ambiguity_count: pkg.ir.ambiguities.length,
    quarantined_units: pkg.ir.contexts.filter((c) => c.kind === "quarantined").length,
    coverage_matrix: coverage,
    constraint_matrix: constraintMatrix,
  };
}
