import type { ExecutionPackage } from "../objects/types.js";

function md(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function packageToMarkdown(pkg: ExecutionPackage): string {
  const lines: string[] = [];
  lines.push(`# AQC execution package ${pkg.package_id}`, "");
  lines.push(`State: ${pkg.state}. Authority: ${pkg.integration.authority} (requires downstream authorization).`, "");
  lines.push(`Package SHA-256 (RFC 8785 canonical form, hash field omitted): ${pkg.integrity.package_sha256}`, "");
  lines.push(`Query ${pkg.query_id}, raw SHA-256 ${pkg.query_sha256}. Profiles: ${pkg.compiler.optimization_profile} / ${pkg.compiler.model_profile}. Compiler ${pkg.compiler.name} ${pkg.compiler.version} (${pkg.compiler.origin}).`, "");
  lines.push("## Requirements", "", "| ID | Category | Objective | Tasks |", "|---|---|---|---|");
  for (const req of pkg.ir.requirements) lines.push(`| ${req.requirement_id} | ${req.category} | ${md(req.objective)} | ${pkg.semantic_evaluation.coverage_matrix.find((c) => c.requirement_id === req.requirement_id)?.task_ids.join(", ") ?? ""} |`);
  lines.push("", "## Constraints", "", "| ID | Category | Polarity | Strength | Scope | Text | Verbatim in prompts |", "|---|---|---|---|---|---|---|");
  for (const con of pkg.ir.constraints) lines.push(`| ${con.constraint_id} | ${con.category} | ${con.polarity} | ${con.strength} | ${con.scope} | ${md(con.text)} | ${pkg.semantic_evaluation.constraint_matrix.find((c) => c.constraint_id === con.constraint_id)?.verbatim_in_prompts ? "yes" : "no"} |`);
  lines.push("", "## Tasks", "");
  for (const id of pkg.topological_order) {
    const task = pkg.tasks.find((t) => t.task_id === id)!;
    lines.push(`### ${task.task_id} (${task.category})`, "", md(task.objective), "");
    lines.push(`Depends on: ${task.dependencies.join(", ") || "none"}. Constraints: ${task.constraints.join(", ") || "none"}. Capabilities: ${task.capability_requirements.join(", ")}. Estimated input tokens: ${task.resource_estimate.input_tokens ?? "unknown"} (estimated).`, "");
    for (const step of task.instructions) lines.push(`- ${md(step)}`);
    lines.push("");
  }
  lines.push("## Parallel execution groups", "");
  pkg.parallel_groups.forEach((group, i) => lines.push(`${i + 1}. ${group.join(", ")}`));
  lines.push("", "## Validation", "", "| Check | Kind | Status | Message |", "|---|---|---|---|");
  for (const check of pkg.validation) lines.push(`| ${check.check} | ${check.kind} | ${check.status} | ${md(check.message)} |`);
  const sem = pkg.semantic_evaluation;
  lines.push("", "## Semantic evaluation (heuristic, empirical; not a proof)", "", `Requirement coverage ${sem.requirement_coverage}, constraint preservation ${sem.constraint_preservation}, atomicity ${sem.atomicity}, context relevance ${sem.context_relevance}, ambiguities ${sem.ambiguity_count}, quarantined units ${sem.quarantined_units}.`, "");
  if (pkg.unresolved_assumptions.length > 0) {
    lines.push("## Unresolved assumptions", "");
    for (const assumption of pkg.unresolved_assumptions) lines.push(`- ${md(assumption)}`);
    lines.push("");
  }
  return lines.join("\n");
}
