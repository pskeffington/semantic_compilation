import type { ExecutionPackage } from "../../objects/types.js";

export interface SourceCoverageReport {
  omitted_requirements: string[];
  incomplete_objectives: { task_id: string; requirement_id: string; reason: string }[];
  unresolved_references: string[];
  mechanically_verified: boolean;
  semantic_equivalence_status: "unverified_heuristic";
}

const TRAILING_INCOMPLETE = /\b(and|or|of|to|for|with|in|on|by|the|a|an|positive|negative)$/i;

/**
 * Evaluates source-to-task requirement coverage before package sealing.
 * Distinguishes mechanically verifiable structural coverage (mapping, span retention,
 * unresolved references) from semantic equivalence, which cannot be formally
 * established without an independent semantic oracle.
 */
export function evaluateSourceCoverage(pkg: ExecutionPackage): SourceCoverageReport {
  const mappedReqs = new Set(pkg.tasks.flatMap((t) => t.source_requirement_ids));
  const omitted_requirements = pkg.ir.requirements
    .map((r) => r.requirement_id)
    .filter((id) => !mappedReqs.has(id));

  const reqById = new Map(pkg.ir.requirements.map((r) => [r.requirement_id, r]));
  const incomplete_objectives: { task_id: string; requirement_id: string; reason: string }[] = [];

  for (const task of pkg.tasks) {
    const obj = task.objective.trim();
    if (!obj) {
      incomplete_objectives.push({
        task_id: task.task_id,
        requirement_id: task.source_requirement_ids[0] ?? "",
        reason: "empty task objective",
      });
      continue;
    }
    if (TRAILING_INCOMPLETE.test(obj)) {
      incomplete_objectives.push({
        task_id: task.task_id,
        requirement_id: task.source_requirement_ids[0] ?? "",
        reason: `objective appears truncated at "${obj.split(/\s+/).pop()}"`,
      });
    }
    for (const reqId of task.source_requirement_ids) {
      const req = reqById.get(reqId);
      if (!req) continue;
      const objLower = obj.toLowerCase();
      const missingTerms = req.terms.filter((term) => !objLower.includes(term.toLowerCase()));
      if (missingTerms.length > 0 && task.source_requirement_ids.length === 1 && !pkg.tasks.some((other) => other.task_id !== task.task_id && other.source_requirement_ids.includes(reqId))) {
        incomplete_objectives.push({
          task_id: task.task_id,
          requirement_id: reqId,
          reason: `missing source requirement term(s): ${missingTerms.join(", ")}`,
        });
      }
    }
  }

  const unresolved_references = pkg.ir.ambiguities
    .filter((a) => a.kind === "unresolved_referent" && a.resolution === "unresolved")
    .flatMap((a) => a.subject_ids);

  const mechanically_verified =
    omitted_requirements.length === 0 &&
    incomplete_objectives.length === 0 &&
    unresolved_references.length === 0;

  return {
    omitted_requirements,
    incomplete_objectives,
    unresolved_references,
    mechanically_verified,
    semantic_equivalence_status: "unverified_heuristic",
  };
}
