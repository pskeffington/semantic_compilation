import assert from "node:assert/strict";
import test from "node:test";
import { compileQuery } from "../src/compiler/pipeline.js";
import { evaluateSourceCoverage } from "../src/compiler/semantic/coverage.js";
import { loadSchemaDirectory } from "../src/schema/validator.js";

const SINGLE_LINE =
  "A diagnostic study reports 90 true positives, 10 false negatives, 180 true negatives and 20 false positives. Calculate sensitivity, specificity, positive predictive value, negative predictive value and diagnostic accuracy. Show each formula.";

const MULTILINE_LF =
  "A diagnostic study reports 90 true positives,\n10 false negatives, 180 true negatives and\n20 false positives.\n\nCalculate sensitivity, specificity, positive\npredictive value, negative predictive value\nand diagnostic accuracy. Show each formula.";

const MULTILINE_CRLF = MULTILINE_LF.replace(/\n/g, "\r\n");

test("C01/C02: single-line, multiline LF, and multiline CRLF preserve all 5 metrics, 4 inputs, and formula dependency", async () => {
  const registry = loadSchemaDirectory("schemas");
  const single = compileQuery({ text: SINGLE_LINE }, registry);
  const multiLf = compileQuery({ text: MULTILINE_LF }, registry);
  const multiCrlf = compileQuery({ text: MULTILINE_CRLF }, registry);

  for (const [label, pkg] of [
    ["single-line", single],
    ["multiline-LF", multiLf],
    ["multiline-CRLF", multiCrlf],
  ] as const) {
    assert.equal(pkg.state, "sealed", `${label} should seal`);
    assert.equal(pkg.tasks.length, 2, `${label} should have 2 tasks`);
    const calcTask = pkg.tasks[0];
    const formulaTask = pkg.tasks[1];

    // All 5 diagnostic metrics preserved in calcTask objective
    for (const metric of [
      "sensitivity",
      "specificity",
      "positive predictive value",
      "negative predictive value",
      "diagnostic accuracy",
    ]) {
      assert.ok(
        calcTask.objective.toLowerCase().includes(metric),
        `${label} missing metric "${metric}" in objective: ${calcTask.objective}`,
      );
    }

    // All 4 numerical inputs preserved in shared context
    const ctxText = pkg.ir.contexts.map((c) => c.text).join(" ");
    for (const num of ["90 true positives", "10 false negatives", "180 true negatives", "20 false positives"]) {
      assert.ok(ctxText.includes(num), `${label} missing numerical context "${num}"`);
    }

    // Formula task depends on calculation task
    assert.deepEqual(
      formulaTask.dependencies,
      [calcTask.task_id],
      `${label} formula task must depend on calculation task`,
    );
    assert.equal(pkg.dependency_graph.edges.length, 1);

    // Source coverage check passes
    const cov = evaluateSourceCoverage(pkg);
    assert.equal(cov.mechanically_verified, true);
    assert.equal(cov.semantic_equivalence_status, "unverified_heuristic");
  }
});

test("C02/C03: standalone referential instruction without preceding objective fails closed", async () => {
  const registry = loadSchemaDirectory("schemas");
  const pkg = compileQuery({ text: "Show each formula." }, registry);
  assert.notEqual(pkg.state, "sealed", "unresolved referential instruction must not seal");
  const cov = evaluateSourceCoverage(pkg);
  assert.equal(cov.mechanically_verified, false);
  assert.ok(cov.unresolved_references.length > 0);
});

test("C01: markdown code blocks and tables preserve internal boundaries", async () => {
  const registry = loadSchemaDirectory("schemas");
  const query =
    "Analyze the following table:\n| Metric | Value |\n| --- | --- |\n| TP | 90 |\n\nCalculate sensitivity.";
  const pkg = compileQuery({ text: query }, registry);
  assert.equal(pkg.state, "sealed");
  assert.ok(pkg.tasks.some((t) => t.objective.includes("Calculate sensitivity")));
});
