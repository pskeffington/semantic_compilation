import { BudgetError, POLICY } from "../limits.js";
import { SCHEMA_VERSION, type AtomicTaskObject, type ChangeRecord, type DependencyObject, type RequirementObject } from "../../objects/types.js";
import { layeredTopologicalSort, reachability, transitiveReduction, type Edge } from "../../verification/kernel.js";
import { CATEGORY_NOMINALS, CATEGORY_RANK, jaccard, significantTerms, stem, verbForms } from "../parsing/lexicon.js";
import { extractTarget, pad } from "../semantic/analyze.js";
import type { CompilerState } from "../state.js";

function newTask(state: CompilerState, requirement: RequirementObject, objective: string, provenance: string[]): AtomicTaskObject {
  return {
    schema_version: SCHEMA_VERSION,
    task_id: "",
    query_id: state.queryId,
    objective,
    category: requirement.category,
    source_requirement_ids: [requirement.requirement_id],
    context_refs: [],
    inputs: [],
    constraints: [],
    dependencies: [],
    instructions: [],
    output_schema: {},
    acceptance_criteria: [],
    verification_requirements: [],
    capability_requirements: [],
    resource_estimate: { input_tokens: null, output_tokens: null, memory_bytes: null, gpu_required: null },
    parallelizable: false,
    unresolved_assumptions: [],
    provenance,
    validation_status: "pending",
  };
}

function enumeration(objective: string): { prefix: string; items: string[] } | null {
  // Preserve alternatives, quoted literals and grouped operands as a single objective.
  if (/["“”‘’\x60()\[\]{}]|\bor\b|\b(?:compare|contrast|rank|combine|merge)\b/i.test(objective)) return null;
  const match = /^(.*?\b(?:for|of|on|covering|across|to)\s+)(.+)$/i.exec(objective);
  if (!match) return null;
  const tail = match[2];
  if (!tail.includes(",") && !/\b(?:each|separate|independent|individually)\b/i.test(objective)) return null;
  const items = tail.split(/\s*,\s*(?:and\s+|or\s+)?|\s+and\s+(?=[^,]*$)/i).map((item) => item.trim()).filter(Boolean);
  if (items.length < 2 || items.some((item) => item.split(/\s+/).length > 6)) return null;
  return { prefix: match[1], items };
}

export function decompose(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const tasks: AtomicTaskObject[] = [];
  for (const requirement of state.requirements) {
    const listed = state.profile.split_enumerations ? enumeration(requirement.objective) : null;
    if (listed) {
      for (const item of listed.items) {
        const provenance = state.addProvenance("split", "atomic_decomposition", [requirement.requirement_id], requirement.spans, `enumeration item "${item}"`);
        tasks.push(newTask(state, requirement, `${listed.prefix}${item}`, [...requirement.provenance, provenance]));
      }
      changes.push({ op: "requirement_split", subject_id: requirement.requirement_id, detail: `split into ${listed.items.length} enumeration tasks` });
      continue;
    }
    const provenance = state.addProvenance("derived", "atomic_decomposition", [requirement.requirement_id], requirement.spans, "one atomic task per requirement");
    tasks.push(newTask(state, requirement, requirement.objective, [...requirement.provenance, provenance]));
    changes.push({ op: "task_created", subject_id: requirement.requirement_id, detail: requirement.objective.slice(0, 80) });
  }
  tasks.forEach((task, i) => (task.task_id = `task-${pad(i + 1)}`));
  for (const task of tasks) for (const ambiguity of state.ambiguities) {
    if (ambiguity.subject_ids.some((id) => task.source_requirement_ids.includes(id))) task.unresolved_assumptions.push(`${ambiguity.ambiguity_id}: ${ambiguity.assumption}`);
  }
  state.tasks = tasks;
  return changes;
}

function headTerm(target: string): string | null {
  const terms = significantTerms(target);
  const words = target.toLowerCase().split(/[^a-z0-9+#.\-]+/).filter(Boolean).map(stem);
  for (let i = words.length - 1; i >= 0; i--) if (terms.includes(words[i])) return words[i];
  return terms[0] ?? null;
}

const PRODUCER_CATEGORIES = new Set(["research", "design", "implement", "analyze", "transform"]);

export function inferDependencies(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const edges = new Map<string, DependencyObject>();
  const requirementOf = new Map(state.requirements.map((req) => [req.requirement_id, req]));
  const indexOfTask = new Map(state.tasks.map((task, i) => [task.task_id, i]));
  const add = (from: string, to: string, kind: DependencyObject["kind"], evidence: string) => {
    if (from === to) return;
    if (indexOfTask.get(from)! >= indexOfTask.get(to)!) return;
    const key = `${from}>${to}`;
    if (edges.has(key)) return;
    if (edges.size >= POLICY.edges) throw new BudgetError("graph edges");
    edges.set(key, { schema_version: SCHEMA_VERSION, dependency_id: "", from_task_id: from, to_task_id: to, kind, evidence });
    changes.push({ op: `edge_${kind}`, subject_id: `${from}->${to}`, detail: evidence });
  };
  const tasksByRequirement = new Map<string, AtomicTaskObject[]>();
  for (const task of state.tasks) for (const id of task.source_requirement_ids) tasksByRequirement.set(id, [...(tasksByRequirement.get(id) ?? []), task]);
  state.requirements.forEach((requirement, index) => {
    const own = tasksByRequirement.get(requirement.requirement_id) ?? [];
    if (requirement.order_marker === "after_previous" && index > 0) {
      if (index >= 2 && /^both(?:$|\s+(?:results|outputs|measurements|documents)$)/i.test(requirement.target.trim())) {
        const other = tasksByRequirement.get(state.requirements[index - 2].requirement_id) ?? [];
        for (const from of other) for (const to of own) add(from.task_id, to.task_id, "explicit_order", "both preceding results requested");
      }
      const previous = tasksByRequirement.get(state.requirements[index - 1].requirement_id) ?? [];
      for (const from of previous) for (const to of own) add(from.task_id, to.task_id, "explicit_order", `"${requirement.text.slice(0, 40)}" follows the preceding requirement`);
    }
    if (requirement.order_marker === "final") {
      for (const earlier of state.requirements.slice(0, index)) for (const from of tasksByRequirement.get(earlier.requirement_id) ?? []) for (const to of own) add(from.task_id, to.task_id, "explicit_order", "final step depends on all preceding work");
    }
  });
  const REFERENTIAL_INSTRUCTION = /\b(each|every|the|these|those|such)\s+(formula|formulas|equation|equations|step|steps|metric|metrics|calculation|calculations|result|results|value|values|output|outputs|measure|measures)\b/i;
  for (let i = 0; i < state.tasks.length; i++) {
    const producer = state.tasks[i];
    if (!PRODUCER_CATEGORIES.has(producer.category)) continue;
    const producerRequirement = requirementOf.get(producer.source_requirement_ids[0])!;
    const head = headTerm(extractTarget(producer.objective, producerRequirement.verb) || producerRequirement.target);
    for (let j = i + 1; j < state.tasks.length; j++) {
      const consumer = state.tasks[j];
      if (consumer.source_requirement_ids.some((id) => producer.source_requirement_ids.includes(id)) && state.profile.split_enumerations) continue;
      if (CATEGORY_RANK[consumer.category] < CATEGORY_RANK[producer.category]) continue;
      const consumerTerms = significantTerms(consumer.objective);
      if (head && consumerTerms.includes(head)) {
        add(producer.task_id, consumer.task_id, "artifact_flow", `consumes artifact "${head}" produced by ${producer.task_id}`);
        continue;
      }
      const consumerWords = new Set(consumer.objective.toLowerCase().split(/[^a-z0-9]+/));
      const nominal = [...verbForms(producerRequirement.verb).filter((form) => form !== producerRequirement.verb), ...(CATEGORY_NOMINALS[producer.category] ?? [])].find((form) => consumerWords.has(form));
      if (nominal) {
        add(producer.task_id, consumer.task_id, "artifact_flow", `refers to the ${producer.category} output of ${producer.task_id} ("${nominal}")`);
        continue;
      }
      if (REFERENTIAL_INSTRUCTION.test(consumer.objective)) {
        add(producer.task_id, consumer.task_id, "artifact_flow", `referential instruction "${consumer.objective}" depends on preceding ${producer.category} objective ${producer.task_id}`);
      }
    }
  }
  const unitOf = new Map(state.requirements.map((req) => [req.requirement_id, state.clauses.find((c) => c.kind === "action" && c.span.start === req.spans[0].start)?.unit_index ?? -1]));
  for (let i = 0; i + 1 < state.requirements.length; i++) {
    const left = state.requirements[i];
    const right = state.requirements[i + 1];
    if (unitOf.get(left.requirement_id) === -1 || unitOf.get(left.requirement_id) !== unitOf.get(right.requirement_id)) continue;
    if (CATEGORY_RANK[left.category] >= CATEGORY_RANK[right.category]) continue;
    for (const from of tasksByRequirement.get(left.requirement_id) ?? []) for (const to of tasksByRequirement.get(right.requirement_id) ?? []) add(from.task_id, to.task_id, "explicit_order", "sequential clauses in the same sentence");
  }
  if (state.profile.intent_order_edges) {
    for (let i = 0; i < state.tasks.length; i++) for (let j = i + 1; j < state.tasks.length; j++) {
      const left = state.tasks[i];
      const right = state.tasks[j];
      if (CATEGORY_RANK[left.category] >= CATEGORY_RANK[right.category]) continue;
      const shared = significantTerms(left.objective).filter((term) => significantTerms(right.objective).includes(term));
      if (shared.length > 0) add(left.task_id, right.task_id, "intent_order", `${left.category} precedes ${right.category} on shared term(s): ${shared.slice(0, 3).join(", ")}`);
    }
  }
  state.dependencies = [...edges.values()];
  return changes;
}

function applyEdges(state: CompilerState): void {
  state.dependencies.forEach((dependency, i) => (dependency.dependency_id = `dep-${pad(i + 1)}`));
  const incoming = new Map<string, string[]>();
  for (const { from_task_id: from, to_task_id: to } of state.dependencies) {
    const sources = incoming.get(to) ?? [];
    sources.push(from);
    incoming.set(to, sources);
  }
  for (const task of state.tasks) task.dependencies = (incoming.get(task.task_id) ?? []).sort();
}

export class GraphConstructionError extends Error {
  constructor(readonly detail: unknown) {
    super(`dependency graph rejected: ${JSON.stringify(detail)}`);
    this.name = "GraphConstructionError";
  }
}

export function buildGraph(state: CompilerState): ChangeRecord[] {
  applyEdges(state);
  const result = layeredTopologicalSort(state.tasks.map((task) => task.task_id), state.dependencies.map((dep) => [dep.from_task_id, dep.to_task_id] as Edge));
  if (!result.ok) throw new GraphConstructionError(result.error);
  state.topologicalOrder = result.order;
  state.parallelGroups = result.layers;
  const parallel = new Set(result.layers.filter((layer) => layer.length > 1).flat());
  for (const task of state.tasks) task.parallelizable = parallel.has(task.task_id);
  return [{ op: "graph_built", subject_id: "graph", detail: `${state.tasks.length} nodes, ${state.dependencies.length} edges, ${result.layers.length} layers` }];
}

export function eliminateRedundancy(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const seenConstraint = new Map<string, string>();
  const removedConstraints = new Set<string>();
  for (const constraint of state.constraints) {
    const key = `${constraint.scope}|${constraint.requirement_ids.join(",")}|${constraint.text.toLowerCase().replace(/\s+/g, " ")}`;
    const canonical = seenConstraint.get(key);
    if (canonical) {
      const target = state.constraints.find((c) => c.constraint_id === canonical)!;
      target.spans.push(...constraint.spans);
      target.provenance.push(state.addProvenance("merge", "redundancy_elimination", [constraint.constraint_id], constraint.spans, `duplicate of ${canonical}`));
      removedConstraints.add(constraint.constraint_id);
      changes.push({ op: "constraint_merged", subject_id: constraint.constraint_id, detail: `merged into ${canonical}` });
    } else seenConstraint.set(key, constraint.constraint_id);
  }
  state.constraints = state.constraints.filter((c) => !removedConstraints.has(c.constraint_id));
  const merged = new Map<string, string>();
  for (let i = 0; i < state.tasks.length; i++) {
    const left = state.tasks[i];
    if (merged.has(left.task_id)) continue;
    for (let j = i + 1; j < state.tasks.length; j++) {
      const right = state.tasks[j];
      if (merged.has(right.task_id) || left.category !== right.category) continue;
      const similarity = jaccard(significantTerms(left.objective), significantTerms(right.objective));
      if (similarity < state.profile.merge_threshold || left.objective !== right.objective) continue;
      if (state.dependencies.some(d => [left.task_id, right.task_id].includes(d.from_task_id) &&
          [left.task_id, right.task_id].includes(d.to_task_id))) continue;
      const redirectNow = (id: string) => merged.get(id) ?? id;
      const currentEdges = state.dependencies
        .map((dep) => [redirectNow(dep.from_task_id), redirectNow(dep.to_task_id)] as Edge)
        .filter(([from, to]) => from !== to && !(from === left.task_id && to === right.task_id) && !(from === right.task_id && to === left.task_id));
      const reach = reachability(state.tasks.map((task) => task.task_id), currentEdges);
      if (reach.get(left.task_id)?.has(right.task_id) || reach.get(right.task_id)?.has(left.task_id)) {
        changes.push({ op: "merge_skipped_path", subject_id: right.task_id, detail: `similar to ${left.task_id} but connected through other tasks; merging would create a cycle` });
        continue;
      }
      merged.set(right.task_id, left.task_id);
      for (const id of right.source_requirement_ids) if (!left.source_requirement_ids.includes(id)) left.source_requirement_ids.push(id);
      for (const assumption of right.unresolved_assumptions) if (!left.unresolved_assumptions.includes(assumption)) left.unresolved_assumptions.push(assumption);
      left.provenance.push(state.addProvenance("merge", "redundancy_elimination", [right.task_id, ...right.source_requirement_ids], [], `merged ${right.task_id} (similarity ${similarity.toFixed(2)})`));
      for (const id of right.source_requirement_ids) {
        const requirement = state.requirements.find((req) => req.requirement_id === id);
        const keeper = state.requirements.find((req) => req.requirement_id === left.source_requirement_ids[0]);
        if (requirement && keeper && requirement !== keeper && !keeper.merged_from.includes(id)) keeper.merged_from.push(id);
      }
      changes.push({ op: "task_merged", subject_id: right.task_id, detail: `merged into ${left.task_id} (jaccard ${similarity.toFixed(2)})` });
    }
  }
  if (merged.size > 0) {
    const redirect = (id: string) => merged.get(id) ?? id;
    const edges = new Map<string, DependencyObject>();
    for (const dependency of state.dependencies) {
      const from = redirect(dependency.from_task_id);
      const to = redirect(dependency.to_task_id);
      if (from === to) continue;
      const key = `${from}>${to}`;
      if (!edges.has(key)) edges.set(key, { ...dependency, from_task_id: from, to_task_id: to });
    }
    state.tasks = state.tasks.filter((task) => !merged.has(task.task_id));
    state.dependencies = [...edges.values()];
  }
  buildGraph(state);
  if (state.profile.transitive_reduction && state.dependencies.length > 1) {
    const nodes = state.tasks.map((task) => task.task_id);
    const edgeList = state.dependencies.map((dep) => [dep.from_task_id, dep.to_task_id] as Edge);
    const { removed } = transitiveReduction(nodes, edgeList);
    // compartmentalizeContext materializes every dependency as an input.
    for (const [from, to] of removed) changes.push({
      op: "binding_preserved", subject_id: `${from}->${to}`,
      detail: "ordering implied by a longer path, direct producer output still required",
    });
  }
  return changes;
}
