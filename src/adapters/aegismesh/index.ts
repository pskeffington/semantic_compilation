import type { ExecutionPackage } from "../../objects/types.js";
import { canonicalize } from "../../canonical/jcs.js";
import { SCHEMA_DIR } from "../../config/paths.js";
import { loadSchemaDirectory } from "../../schema/validator.js";
import { structuralChecks } from "../../verification/validate.js";
import { INTEGRATION_CONTRACTS, verifyPackageIntegrity } from "../../compiler/pipeline.js";

export class ProposalError extends Error {}

let schemas: ReturnType<typeof loadSchemaDirectory> | undefined;

export function assertCurrentProposal(pkg: ExecutionPackage, expectedDigest: string): void {
  const registry = schemas ??= loadSchemaDirectory(SCHEMA_DIR);
  if (registry.validate("https://aqc.local/schemas/execution-package.schema.json", pkg).length ||
      pkg.state !== "sealed" || !pkg.tasks.length || pkg.tasks.some(t => t.validation_status !== "valid") ||
      pkg.integrity.package_sha256 !== expectedDigest || !verifyPackageIntegrity(pkg)) {
    throw new ProposalError("Invalid, stale or unsealed package");
  }
  const checks = structuralChecks(pkg, registry);
  const required = [...checks.map(c => c.check), "package_schema_validation"].sort();
  if (checks.some(c => c.status !== "passed") || pkg.validation.some(c => c.status !== "passed") ||
      canonicalize(required) !== canonicalize(pkg.validation.map(c => c.check).sort()) ||
      !pkg.integration.provisional ||
      Object.entries(INTEGRATION_CONTRACTS).some(([k,v]) => pkg.integration[k as keyof typeof pkg.integration] !== v)) {
    throw new ProposalError("Contract or validation mismatch");
  }
  const taskIds = new Set(pkg.tasks.map(t => t.task_id));
  if (pkg.capability_requirements.some(c => !taskIds.has(c.task_id))) throw new ProposalError("Unknown capability owner");
  for (const task of pkg.tasks) {
    const names = pkg.capability_requirements.filter(c => c.task_id === task.task_id).map(c => c.capability);
    if (new Set(names).size !== names.length || canonicalize(names.sort()) !== canonicalize([...task.capability_requirements].sort())) {
      throw new ProposalError("Capability metadata mismatch");
    }
  }
}

export interface WorkloadProposal {
  api_version: string;
  kind: "WorkloadProposal";
  provisional: true;
  metadata: { proposal_id: string; query_id: string; package_id: string; package_sha256: string; origin: string; compiler_version: string };
  authority: { state: "proposed"; requires_authorization: true; policy_evaluation: "pending"; reservation: null };
  spec: {
    tasks: { task_ref: string; objective: string; capability_requirements: string[]; advisory_resources: { input_tokens: number | null; output_tokens: number | null; memory_bytes: number | null; gpu_required: boolean | null; basis: "estimated" }; depends_on: string[] }[];
    topological_order: string[];
    parallel_groups: string[][];
  };
}

function projectWorkload(pkg: ExecutionPackage): WorkloadProposal {
  return {
    api_version: INTEGRATION_CONTRACTS.aegismesh_types_contract,
    kind: "WorkloadProposal",
    provisional: true,
    metadata: { proposal_id: `proposal-${pkg.integrity.package_sha256.slice(0, 16)}`, query_id: pkg.query_id, package_id: pkg.package_id, package_sha256: pkg.integrity.package_sha256, origin: pkg.compiler.origin, compiler_version: pkg.compiler.version },
    authority: { state: "proposed", requires_authorization: true, policy_evaluation: "pending", reservation: null },
    spec: {
      tasks: pkg.tasks.map((task) => ({ task_ref: task.task_id, objective: task.objective, capability_requirements: [...task.capability_requirements], advisory_resources: { ...task.resource_estimate, basis: "estimated" }, depends_on: [...task.dependencies] })),
      topological_order: [...pkg.topological_order],
      parallel_groups: pkg.parallel_groups.map((group) => [...group]),
    },
  };
}

export interface WorkforceTaskGraph {
  contract: string;
  provisional: true;
  graph_id: string;
  package_sha256: string;
  delegation: { max_depth: number; independent_review_required: true };
  nodes: { node_id: string; objective: string; acceptance_criteria: string[]; evidence_required: string[]; output_schema: Record<string, unknown>; review: { independent: true; reviewer_must_differ_from_executor: true } }[];
  edges: { from: string; to: string; kind: string }[];
  execution_groups: string[][];
}

function projectGraph(pkg: ExecutionPackage): WorkforceTaskGraph {
  return {
    contract: INTEGRATION_CONTRACTS.workforce_graph_contract,
    provisional: true,
    graph_id: `graph-${pkg.integrity.package_sha256.slice(0, 16)}`,
    package_sha256: pkg.integrity.package_sha256,
    delegation: { max_depth: 1, independent_review_required: true },
    nodes: pkg.tasks.map((task) => ({ node_id: task.task_id, objective: task.objective, acceptance_criteria: [...task.acceptance_criteria], evidence_required: [...task.verification_requirements], output_schema: structuredClone(task.output_schema), review: { independent: true, reviewer_must_differ_from_executor: true } })),
    edges: pkg.dependency_graph.edges.map((edge) => ({ from: edge.from_task_id, to: edge.to_task_id, kind: edge.kind })),
    execution_groups: pkg.parallel_groups.map((group) => [...group]),
  };
}

export interface CoreSubmission {
  contract: string;
  provisional: true;
  submission_kind: "proposal";
  idempotency_key: string;
  requested_state: "pending_authorization";
  package_ref: { package_id: string; package_sha256: string; canonicalization: "RFC8785"; hash_algorithm: "SHA-256" };
  workload: WorkloadProposal;
  task_graph: WorkforceTaskGraph;
}

export function toWorkloadProposal(pkg: ExecutionPackage): WorkloadProposal {
  assertCurrentProposal(pkg, pkg.integrity.package_sha256);
  return projectWorkload(pkg);
}

export function toWorkforceTaskGraph(pkg: ExecutionPackage): WorkforceTaskGraph {
  assertCurrentProposal(pkg, pkg.integrity.package_sha256);
  return projectGraph(pkg);
}

export function toCoreSubmission(pkg: ExecutionPackage, expectedDigest = pkg.integrity.package_sha256): CoreSubmission {
  assertCurrentProposal(pkg, expectedDigest);
  return {
    contract: INTEGRATION_CONTRACTS.core_submission_contract,
    provisional: true,
    submission_kind: "proposal",
    idempotency_key: pkg.integrity.package_sha256,
    requested_state: "pending_authorization",
    package_ref: { package_id: pkg.package_id, package_sha256: pkg.integrity.package_sha256, canonicalization: "RFC8785", hash_algorithm: "SHA-256" },
    workload: projectWorkload(pkg),
    task_graph: projectGraph(pkg),
  };
}
