import {
  SCHEMA_VERSION,
  type AmbiguityObject,
  type AtomicTaskObject,
  type CapabilityRequirementObject,
  type CompiledQueryObject,
  type ConstraintObject,
  type ContextObject,
  type DependencyObject,
  type EntityObject,
  type IntentObject,
  type OptimizationRecord,
  type ProvenanceRecord,
  type RequirementObject,
  type ResourceEstimateObject,
  type Span,
  type ValidationRecord,
} from "../objects/types.js";
import type { Unit } from "./parsing/segment.js";
import type { ClauseRecord } from "./semantic/analyze.js";

export type OptimizationProfileName =
  | "balanced"
  | "minimum_tokens"
  | "maximum_fidelity"
  | "maximum_parallelization"
  | "scientific_research"
  | "software_engineering"
  | "formal_verification";

export interface OptimizationProfile {
  name: OptimizationProfileName;
  description: string;
  benchmark_control?: boolean;
  merge_threshold: number;
  context_min_overlap: number;
  include_all_context: boolean;
  intent_order_edges: boolean;
  split_enumerations: boolean;
  transitive_reduction: boolean;
  max_prompt_tokens: number;
  instruction_detail: "concise" | "standard" | "detailed";
  extra_verification: string[];
  extra_instructions: string[];
}

const base: Omit<OptimizationProfile, "name" | "description"> = {
  merge_threshold: 0.8,
  context_min_overlap: 1,
  include_all_context: false,
  intent_order_edges: true,
  split_enumerations: false,
  transitive_reduction: true,
  max_prompt_tokens: 6000,
  instruction_detail: "standard",
  extra_verification: [],
  extra_instructions: [],
};

export const OPTIMIZATION_PROFILES: Record<OptimizationProfileName, OptimizationProfile> = {
  balanced: { ...base, name: "balanced", description: "Default trade-off between fidelity, token use, and parallelism." },
  minimum_tokens: { ...base, name: "minimum_tokens", description: "Smallest prompts that keep every required item.", merge_threshold: 0.7, context_min_overlap: 2, max_prompt_tokens: 2500, instruction_detail: "concise" },
  maximum_fidelity: { ...base, name: "maximum_fidelity", description: "Materializes all context and merges only near-identical requirements.", merge_threshold: 0.95, context_min_overlap: 0, include_all_context: true, max_prompt_tokens: 16000, instruction_detail: "detailed" },
  maximum_parallelization: { ...base, name: "maximum_parallelization", description: "Omits inferred intent-order edges and splits enumerations into parallel tasks.", intent_order_edges: false, split_enumerations: true },
  scientific_research: {
    ...base,
    name: "scientific_research",
    description: "Research rigor: uncertainty, provenance, and causal language discipline.",
    merge_threshold: 0.85,
    include_all_context: true,
    max_prompt_tokens: 12000,
    instruction_detail: "detailed",
    extra_verification: ["primary_sources_cited", "uncertainty_reported", "assumptions_stated"],
    extra_instructions: ["Distinguish association, prediction, and causal inference explicitly.", "Report uncertainty (intervals or error bounds) for every quantitative claim.", "Cite primary sources with verifiable identifiers; never invent citations."],
  },
  software_engineering: {
    ...base,
    name: "software_engineering",
    description: "Engineering discipline: buildable artifacts, tests, minimal diffs.",
    split_enumerations: true,
    extra_verification: ["build_succeeds", "tests_added_or_updated", "no_unrelated_changes"],
    extra_instructions: ["Inspect existing code before modifying it and preserve unrelated functionality.", "Provide or update automated tests for every behavioral change."],
  },
  formal_verification: {
    ...base,
    name: "formal_verification",
    description: "Formal methods: precise statements and machine-checked evidence.",
    merge_threshold: 0.9,
    max_prompt_tokens: 12000,
    instruction_detail: "detailed",
    extra_verification: ["statement_formalized", "machine_checked_or_gap_reported", "proof_vs_test_distinguished"],
    extra_instructions: ["State every property formally before attempting a proof.", "Distinguish machine-checked proof, bounded checking, and testing; report any unproved gap."],
  },
};

export class CompilerState {
  units: Unit[] = [];
  clauses: ClauseRecord[] = [];
  entities: EntityObject[] = [];
  contexts: ContextObject[] = [];
  requirements: RequirementObject[] = [];
  constraints: ConstraintObject[] = [];
  intents: IntentObject[] = [];
  ambiguities: AmbiguityObject[] = [];
  pendingAmbiguities: Omit<AmbiguityObject, "schema_version" | "ambiguity_id">[] = [];
  redactions: { kind: string; count: number }[] = [];
  tasks: AtomicTaskObject[] = [];
  dependencies: DependencyObject[] = [];
  topologicalOrder: string[] = [];
  parallelGroups: string[][] = [];
  capabilities: CapabilityRequirementObject[] = [];
  estimates: ResourceEstimateObject[] = [];
  prompts: CompiledQueryObject[] = [];
  validation: ValidationRecord[] = [];
  records: OptimizationRecord[] = [];
  provenance: ProvenanceRecord[] = [];

  constructor(
    readonly queryId: string,
    readonly rawSha256: string,
    public normalized: string,
    readonly profile: OptimizationProfile,
    readonly modelProfileName: string,
  ) {}

  addProvenance(kind: ProvenanceRecord["kind"], pass: string, sourceIds: string[], spans: Span[], note: string): string {
    const id = `prov-${String(this.provenance.length + 1).padStart(3, "0")}`;
    this.provenance.push({ schema_version: SCHEMA_VERSION, provenance_id: id, kind, pass, source_ids: [...sourceIds], spans: spans.map((s) => ({ ...s })), note });
    return id;
  }

  snapshot(): unknown {
    return {
      units: this.units,
      clauses: this.clauses,
      provenance: this.provenance,
      pendingAmbiguities: this.pendingAmbiguities,
      entities: this.entities,
      contexts: this.contexts,
      requirements: this.requirements,
      constraints: this.constraints,
      intents: this.intents,
      ambiguities: this.ambiguities,
      tasks: this.tasks,
      dependencies: this.dependencies,
      order: this.topologicalOrder,
      groups: this.parallelGroups,
      capabilities: this.capabilities,
      estimates: this.estimates,
      prompts: this.prompts,
      validation: this.validation,
    };
  }
}
