export const SCHEMA_VERSION = "1.0.0";
export const IR_VERSION = "aqc-ir/1.0.0";
export const PACKAGE_SCHEMA = "aqc-execution-package/1.0.0";
export const TASK_CONTRACT = "AtomicTaskContractV1";
export const COMPILER_NAME = "atomic-query-compiler";
export const COMPILER_VERSION = "0.1.0";
export const IMPLEMENTATION_ORIGIN = "claude";

export type IntentCategory =
  | "research"
  | "design"
  | "implement"
  | "analyze"
  | "transform"
  | "verify"
  | "document"
  | "coordinate"
  | "explain";

export type ValidationStatus = "pending" | "valid" | "invalid";

export interface Span {
  start: number;
  end: number;
}

export interface ProvenanceRecord {
  schema_version: string;
  provenance_id: string;
  kind: "user_input" | "derived" | "merge" | "split" | "user_edit" | "policy";
  pass: string;
  source_ids: string[];
  spans: Span[];
  note: string;
}

export interface QueryObject {
  schema_version: string;
  query_id: string;
  raw_sha256: string;
  normalized_text: string;
  normalized_sha256: string;
  redactions: number;
  char_count: number;
  provenance: string[];
}

export interface IntentObject {
  schema_version: string;
  intent_id: string;
  query_id: string;
  category: IntentCategory;
  verb: string;
  target: string;
  requirement_ids: string[];
  provenance: string[];
}

export interface EntityObject {
  schema_version: string;
  entity_id: string;
  kind: "file" | "url" | "version" | "quantity" | "quoted" | "code" | "technology";
  text: string;
  normalized: string;
  spans: Span[];
}

export interface ContextObject {
  schema_version: string;
  context_id: string;
  query_id: string;
  kind: "background" | "reference" | "quarantined";
  text: string;
  trust: "untrusted";
  entity_ids: string[];
  terms: string[];
  token_estimate: number;
  provenance: string[];
}

export interface RequirementObject {
  schema_version: string;
  requirement_id: string;
  query_id: string;
  text: string;
  objective: string;
  verb: string;
  category: IntentCategory;
  target: string;
  priority: "required" | "optional";
  order_marker: "none" | "first" | "sequential" | "after_previous" | "final";
  terms: string[];
  entity_ids: string[];
  spans: Span[];
  merged_from: string[];
  provenance: string[];
}

export type ConstraintCategory =
  | "prohibition"
  | "technology"
  | "format"
  | "quantitative_limit"
  | "temporal"
  | "quality"
  | "scope"
  | "process";

export interface ConstraintObject {
  schema_version: string;
  constraint_id: string;
  query_id: string;
  text: string;
  category: ConstraintCategory;
  polarity: "require" | "prohibit";
  strength: "hard" | "soft";
  scope: "global" | "scoped";
  requirement_ids: string[];
  terms: string[];
  spans: Span[];
  provenance: string[];
}

export interface AmbiguityObject {
  schema_version: string;
  ambiguity_id: string;
  kind: "vague_term" | "unresolved_referent" | "contradiction" | "injection_suspected" | "embedded_command" | "credential_redacted" | "no_actionable_requirement";
  text: string;
  subject_ids: string[];
  resolution: "unresolved" | "quarantined" | "assumed";
  assumption: string;
}

export interface TaskInput {
  name: string;
  source: string;
  description: string;
}

export interface ResourceEstimate {
  input_tokens: number | null;
  output_tokens: number | null;
  memory_bytes: number | null;
  gpu_required: boolean | null;
}

export interface AtomicTaskObject {
  schema_version: string;
  task_id: string;
  query_id: string;
  objective: string;
  category: IntentCategory;
  source_requirement_ids: string[];
  context_refs: string[];
  inputs: TaskInput[];
  constraints: string[];
  dependencies: string[];
  instructions: string[];
  output_schema: Record<string, unknown>;
  acceptance_criteria: string[];
  verification_requirements: string[];
  capability_requirements: string[];
  resource_estimate: ResourceEstimate;
  parallelizable: boolean;
  unresolved_assumptions: string[];
  provenance: string[];
  validation_status: ValidationStatus;
}

export interface DependencyObject {
  schema_version: string;
  dependency_id: string;
  from_task_id: string;
  to_task_id: string;
  kind: "explicit_order" | "artifact_flow" | "intent_order" | "decomposition_order" | "user_edit";
  evidence: string;
}

export interface CapabilityRequirementObject {
  schema_version: string;
  capability_id: string;
  task_id: string;
  capability: string;
  level: "required" | "preferred";
  rationale: string;
}

export interface ResourceEstimateObject {
  schema_version: string;
  estimate_id: string;
  task_id: string;
  estimate: ResourceEstimate;
  basis: "estimated" | "measured" | "unknown";
  method: string;
}

export interface ChangeRecord {
  op: string;
  subject_id: string;
  detail: string;
}

export interface OptimizationRecord {
  schema_version: string;
  record_id: string;
  pass: string;
  sequence: number;
  profile: string;
  input_sha256: string;
  output_sha256: string;
  changes: ChangeRecord[];
  status: "applied" | "no_change" | "warning" | "failed";
}

export interface ValidationRecord {
  schema_version: string;
  validation_id: string;
  check: string;
  kind: "structural" | "semantic" | "schema";
  status: "passed" | "failed" | "warning";
  subject_ids: string[];
  message: string;
}

export interface CompiledQueryObject {
  schema_version: string;
  compiled_id: string;
  task_id: string;
  model_profile: string;
  format: "xml_tagged" | "markdown_sections";
  system: string;
  user: string;
  data_boundary: string;
  materialized_context_ids: string[];
  output_contract_mode: "provider_enforced" | "prompt_embedded";
  token_estimate: { input_tokens: number; basis: "estimated"; method: string };
}

export interface DependencyGraph {
  nodes: string[];
  edges: DependencyObject[];
}

export interface IntermediateRepresentation {
  ir_version: string;
  query: QueryObject;
  intents: IntentObject[];
  entities: EntityObject[];
  contexts: ContextObject[];
  requirements: RequirementObject[];
  constraints: ConstraintObject[];
  ambiguities: AmbiguityObject[];
}

export interface IntegrationMetadata {
  task_contract: string;
  aegismesh_types_contract: string;
  workforce_graph_contract: string;
  core_submission_contract: string;
  ai_router_contract: string;
  mcp_protocol_version: string;
  provisional: boolean;
  authority: "proposed_workload";
  requires_downstream_authorization: boolean;
}

export interface ExecutionPackage {
  schema_version: string;
  package_schema: string;
  package_id: string;
  state: "draft" | "validated" | "sealed" | "invalid";
  query_id: string;
  query_sha256: string;
  compiler: { name: string; version: string; origin: string; optimization_profile: string; model_profile: string; semantic_provider: string };
  ir: IntermediateRepresentation;
  tasks: AtomicTaskObject[];
  dependency_graph: DependencyGraph;
  topological_order: string[];
  parallel_groups: string[][];
  compiled_prompts: CompiledQueryObject[];
  capability_requirements: CapabilityRequirementObject[];
  resource_estimates: ResourceEstimateObject[];
  validation: ValidationRecord[];
  semantic_evaluation: SemanticEvaluation;
  optimization_records: OptimizationRecord[];
  unresolved_assumptions: string[];
  provenance: ProvenanceRecord[];
  baseline_prompt: { text: string; token_estimate: number; basis: "estimated" };
  integration: IntegrationMetadata;
  integrity: { canonicalization: "RFC8785"; hash_algorithm: "SHA-256"; hash_scope: string; package_sha256: string };
}

export interface SemanticEvaluation {
  method: string;
  evidence_class: "heuristic_empirical";
  requirement_coverage: number;
  constraint_preservation: number;
  atomicity: number;
  context_relevance: number;
  context_policy: "include_all" | "relevance_filtered";
  ambiguity_count: number;
  quarantined_units: number;
  coverage_matrix: { requirement_id: string; task_ids: string[] }[];
  constraint_matrix: { constraint_id: string; task_ids: string[]; verbatim_in_prompts: boolean }[];
}
