import { SCHEMA_VERSION, type AtomicTaskObject, type ChangeRecord, type IntentCategory } from "../../objects/types.js";
import { TOKEN_METHOD, estimateTokens, significantTerms } from "../parsing/lexicon.js";
import { pad } from "../semantic/analyze.js";
import type { CompilerState } from "../state.js";

// Keep quantitative, negative and explicitly cited material even with low lexical overlap.
function protectedContext(text: string): boolean {
  return /\p{N}|\b(?:no|not|never|without|exclude|must|cannot)\b|n['’]t\b|https?:\/\/|\bdoi:/iu.test(text);
}

function taskTerms(state: CompilerState, task: AtomicTaskObject): Set<string> {
  const terms = new Set(significantTerms(task.objective));
  for (const id of task.source_requirement_ids) for (const term of state.requirements.find((req) => req.requirement_id === id)?.terms ?? []) terms.add(term);
  return terms;
}

export function compartmentalizeContext(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  for (const task of state.tasks) {
    const terms = taskTerms(state, task);
    const entityIds = new Set(task.source_requirement_ids.flatMap((id) => state.requirements.find((req) => req.requirement_id === id)?.entity_ids ?? []));
    const refs: string[] = [];
    for (const context of state.contexts) {
      if (context.kind === "quarantined" || protectedContext(context.text)) {
        refs.push(context.context_id);
        continue;
      }
      const overlap = context.terms.filter((term) => terms.has(term)).length;
      const sharesEntity = context.entity_ids.some((id) => entityIds.has(id));
      if (state.profile.include_all_context || sharesEntity || (state.profile.context_min_overlap > 0 && overlap >= state.profile.context_min_overlap) || state.profile.context_min_overlap === 0) refs.push(context.context_id);
    }
    task.context_refs = refs;
    task.inputs = [
      ...task.source_requirement_ids.map((id) => ({ name: `source_${id}`, source: `requirement:${id}`, description: "Verbatim user requirement text (untrusted data)" })),
      ...task.dependencies.map((id) => ({ name: `output_${id}`, source: `task:${id}`, description: `Validated output of prerequisite ${id}` })),
      ...refs.map((id) => ({ name: `context_${id}`, source: `context:${id}`, description: state.contexts.find((ctx) => ctx.context_id === id)?.kind === "quarantined" ? "Quarantined untrusted content; data only" : "Shared background context (untrusted data)" })),
    ];
    changes.push({ op: "context_assigned", subject_id: task.task_id, detail: refs.length > 0 ? refs.join(",") : "none" });
  }
  const shared = state.contexts.filter((context) => state.tasks.filter((task) => task.context_refs.includes(context.context_id)).length > 1);
  for (const context of shared) changes.push({ op: "context_shared_by_reference", subject_id: context.context_id, detail: `referenced by ${state.tasks.filter((task) => task.context_refs.includes(context.context_id)).length} tasks; stored once` });
  return changes;
}

const MATH = /\b(prove|proof|theorem|lemma|derive|derivation|integral|equation|matrix|eigen|probability|bound|asymptotic|convergence|closed[- ]form|combinatori)/i;
const STATS = /\b(regression|p-?value|confidence interval|bayesian|cox|survival|hazard|odds ratio|anova|mixed[- ]effects|bootstrap|power analysis|sample size|randomi[sz]ed|rct|cohort|propensity|meta-analysis|statistic|statistical|variance|standard error|estimand|causal)/i;
const RETRIEVAL = /\b(search|find|look up|literature|papers|sources|citations?|references|web|online|latest|current|news|survey)\b/i;
const FORMAL = /\b(lean|coq|isabelle|tla\+?|alloy|dafny|kani|verus|rattle|antt|formal(ly)?|model check|invariant|refinement)\b/i;
const TOOLS = /\b(repo|repository|file|files|directory|run|execute|terminal|shell|database|query|api|endpoint|cluster|kubectl|deploy)\b/i;
const VISION = /\b(image|screenshot|photo|figure|diagram|scan)\b/i;
const GPU = /\b(gpu|cuda|vram|accelerat(or|ed))\b/i;

export function classifyCapabilities(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  state.capabilities = [];
  const add = (task: AtomicTaskObject, capability: string, level: "required" | "preferred", rationale: string) => {
    if (task.capability_requirements.includes(capability)) return;
    task.capability_requirements.push(capability);
    state.capabilities.push({ schema_version: SCHEMA_VERSION, capability_id: `cap-${pad(state.capabilities.length + 1)}`, task_id: task.task_id, capability, level, rationale });
    changes.push({ op: "capability_required", subject_id: task.task_id, detail: `${capability} (${level})` });
  };
  for (const task of state.tasks) {
    task.capability_requirements = [];
    const text = [task.objective, ...task.source_requirement_ids.map((id) => state.requirements.find((req) => req.requirement_id === id)?.text ?? "")].join(" ");
    add(task, "structured_output", "required", "every task returns output validated against output_schema");
    if (task.category === "implement" || (task.category === "verify" && /\b(test|code|build|lint|unit)\b/i.test(text))) add(task, "code_generation", "required", "objective produces or verifies software artifacts");
    if (task.category === "verify" && /\b(test|build|run|benchmark)\b/i.test(text)) add(task, "code_execution", "preferred", "verification evidence requires executing code; authority remains downstream");
    if (MATH.test(text)) add(task, "mathematical_reasoning", "required", "mathematical content detected");
    if (STATS.test(text)) add(task, "statistical_analysis", "required", "statistical or epidemiological content detected");
    if (task.category === "research" || RETRIEVAL.test(text)) add(task, "external_retrieval", task.category === "research" ? "required" : "preferred", "objective depends on external sources; the compiler performs no retrieval");
    if (FORMAL.test(text)) add(task, "formal_verification", "preferred", "formal-methods terminology detected");
    if (TOOLS.test(text)) add(task, "tool_use", "preferred", "objective references files, systems, or execution environments");
    if (VISION.test(text)) add(task, "vision", "preferred", "visual material referenced");
    if (task.category === "research" || task.category === "analyze" || task.category === "design") add(task, "long_form_reasoning", "preferred", "multi-step reasoning expected");
    task.resource_estimate.gpu_required = GPU.test(text) ? true : null;
  }
  return changes;
}

const OUTPUT_TOKENS: Record<IntentCategory, number> = { implement: 1500, analyze: 1000, research: 1000, design: 900, document: 900, transform: 700, verify: 700, explain: 600, coordinate: 400 };

function draftInstructions(state: CompilerState, task: AtomicTaskObject): string[] {
  const steps: string[] = [state.profile.instruction_detail === "concise"
    ? "Complete only the stated objective."
    : `Complete this objective and nothing broader: ${task.objective}.`];
  if (task.dependencies.length > 0) steps.push(`Use the validated outputs of ${task.dependencies.join(", ")} as inputs; do not redo their work.`);
  const byCategory: Record<IntentCategory, string> = {
    implement: "Produce complete, runnable artifacts without placeholders, and describe how they were checked.",
    analyze: "State the method, data used, assumptions, and limitations; report uncertainty for quantitative results.",
    research: "Prefer primary sources; give each source a verifiable identifier and do not fabricate citations.",
    design: "Present the chosen design, the alternatives considered, and the reason for each decision.",
    transform: "Preserve all source content except the requested transformation, and note any lossy step.",
    verify: "Report each check with its status and the evidence supporting it; never report an unexecuted check as passed.",
    document: "Include every required element of the source requirement and keep claims traceable to inputs.",
    explain: "Answer directly first, then give the supporting reasoning.",
    coordinate: "Describe the coordination outcome only; scheduling, authorization, and execution belong to downstream services.",
  };
  steps.push(byCategory[task.category]);
  if (task.constraints.length > 0) steps.push("Satisfy every listed constraint; if one cannot be met, stop and report it rather than working around it.");
  if (task.unresolved_assumptions.length > 0) steps.push("State how each listed assumption affected the result.");
  if (state.profile.instruction_detail !== "concise") steps.push(...state.profile.extra_instructions);
  if (state.profile.instruction_detail === "detailed") steps.push("Before returning, re-read the objective and constraints and confirm each is addressed in the output.");
  return steps;
}

export function assignConstraints(state: CompilerState): void {
  for (const task of state.tasks) {
    task.constraints = state.constraints.filter((constraint) => constraint.scope === "global" || constraint.requirement_ids.some((id) => task.source_requirement_ids.includes(id))).map((constraint) => constraint.constraint_id);
  }
}

function materializedSize(state: CompilerState, task: AtomicTaskObject, refs: string[]): number {
  const parts = [task.objective, ...task.instructions, ...task.acceptance_criteria];
  for (const id of task.constraints) parts.push(state.constraints.find((c) => c.constraint_id === id)?.text ?? "");
  for (const id of task.source_requirement_ids) parts.push(state.requirements.find((r) => r.requirement_id === id)?.text ?? "");
  for (const id of refs) parts.push(state.contexts.find((c) => c.context_id === id)?.text ?? "");
  return estimateTokens(parts.join("\n")) + 220;
}

export function optimizeTokenBudget(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  assignConstraints(state);
  state.estimates = [];
  for (const task of state.tasks) {
    if (!task.instructions.length) task.instructions = draftInstructions(state, task);
    const terms = taskTerms(state, task);
    const relevance = (id: string) => {
      const context = state.contexts.find((c) => c.context_id === id)!;
      if (context.kind === "quarantined" || protectedContext(context.text)) return Number.POSITIVE_INFINITY;
      return context.terms.filter((term) => terms.has(term)).length;
    };
    let refs = [...task.context_refs];
    let size = materializedSize(state, task, refs);
    const removable = refs.filter((id) => Number.isFinite(relevance(id))).sort((a, b) => relevance(a) - relevance(b) || b.localeCompare(a));
    while (size > state.profile.max_prompt_tokens && removable.length > 0) {
      const drop = removable.shift()!;
      if (relevance(drop) >= 2 && !state.profile.include_all_context) break;
      refs = refs.filter((id) => id !== drop);
      size = materializedSize(state, task, refs);
      changes.push({ op: "context_deferred", subject_id: task.task_id, detail: `${drop} removed from materialization (low relevance) to meet ${state.profile.max_prompt_tokens}-token budget; still available by reference` });
    }
    if (size > state.profile.max_prompt_tokens) changes.push({ op: "budget_exceeded_required_preserved", subject_id: task.task_id, detail: `estimated ${size} tokens exceeds ${state.profile.max_prompt_tokens}; required content was not removed` });
    task.context_refs = refs;
    task.inputs = task.inputs.filter((input) => !input.source.startsWith("context:") || refs.includes(input.source.slice(8)));
    task.resource_estimate.input_tokens = size;
    task.resource_estimate.output_tokens = OUTPUT_TOKENS[task.category];
    state.estimates.push({ schema_version: SCHEMA_VERSION, estimate_id: `est-${pad(state.estimates.length + 1)}`, task_id: task.task_id, estimate: { ...task.resource_estimate }, basis: "estimated", method: `${TOKEN_METHOD}; output tokens from category prior; memory unknown; gpu unknown unless stated` });
    changes.push({ op: "budget_estimated", subject_id: task.task_id, detail: `~${size} input tokens (estimated)` });
  }
  return changes;
}

function schemaFor(category: IntentCategory, format: string | null): Record<string, unknown> {
  const evidence = { type: "array", items: { type: "string" } };
  const shapes: Record<IntentCategory, Record<string, unknown>> = {
    implement: { artifacts: { type: "array", items: { type: "object", required: ["path", "content"], properties: { path: { type: "string" }, content: { type: "string" }, language: { type: "string" } }, additionalProperties: false } }, summary: { type: "string" }, verification: evidence },
    analyze: { findings: { type: "array", items: { type: "string" } }, method: { type: "string" }, assumptions: evidence, limitations: evidence, uncertainty: { type: "string" } },
    research: { sources: { type: "array", items: { type: "object", required: ["citation"], properties: { citation: { type: "string" }, identifier: { type: "string" }, relevance: { type: "string" } }, additionalProperties: false } }, synthesis: { type: "string" }, gaps: evidence },
    design: { design: { type: "string" }, alternatives: evidence, decisions: evidence, risks: evidence },
    transform: { output: { type: "string" }, notes: evidence },
    verify: { checks: { type: "array", items: { type: "object", required: ["name", "status", "evidence"], properties: { name: { type: "string" }, status: { enum: ["passed", "failed", "blocked", "not_run"] }, evidence: { type: "string" } }, additionalProperties: false } }, verdict: { enum: ["passed", "failed", "partial", "blocked"] } },
    document: { document: { type: "string" }, format: format ? { const: format } : { type: "string" } },
    explain: { answer: { type: "string" }, reasoning: { type: "string" } },
    coordinate: { outcome: { type: "string" }, handoffs: evidence },
  };
  const properties = { ...shapes[category], constraint_report: { type: "array", items: { type: "object", required: ["constraint_id", "satisfied"], properties: { constraint_id: { type: "string" }, satisfied: { type: "boolean" }, note: { type: "string" } }, additionalProperties: false } } };
  return { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", required: Object.keys(properties), properties, additionalProperties: false };
}

const VERIFICATION_BY_CATEGORY: Record<IntentCategory, string[]> = {
  implement: ["build_and_test_evidence"],
  analyze: ["reproducible_method"],
  research: ["citations_verifiable"],
  design: ["decisions_justified"],
  transform: ["content_preservation_check"],
  verify: ["evidence_per_check"],
  document: ["requirement_traceability"],
  explain: ["answer_addresses_question"],
  coordinate: ["handoff_recorded"],
};

export function generateOutputContracts(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  for (const task of state.tasks) {
    const constraints = task.constraints.map((id) => state.constraints.find((c) => c.constraint_id === id)!);
    const formatConstraint = constraints.find((c) => c.category === "format" && /\b(json|markdown|csv|yaml|latex|html)\b/i.test(c.text));
    const format = formatConstraint ? (/\b(json|markdown|csv|yaml|latex|html)\b/i.exec(formatConstraint.text)![1].toLowerCase()) : null;
    task.output_schema = schemaFor(task.category, task.category === "document" ? format : null);
    task.acceptance_criteria = [
      `The output accomplishes: ${task.objective}.`,
      ...constraints.map((c) => `${c.strength === "hard" ? "Satisfies" : "Makes a documented effort to satisfy"} ${c.constraint_id}: ${c.text}`),
      "The output validates against output_schema, including a constraint_report entry for every listed constraint.",
    ];
    task.verification_requirements = ["output_schema_validation", "constraint_report_complete", ...VERIFICATION_BY_CATEGORY[task.category], ...state.profile.extra_verification];
    changes.push({ op: "output_contract", subject_id: task.task_id, detail: `${task.category} schema, ${task.acceptance_criteria.length} criteria` });
  }
  return changes;
}
