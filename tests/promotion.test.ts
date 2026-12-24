import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileQuery, verifyPackageIntegrity } from "../src/compiler/pipeline.js";
import { loadSchemaDirectory } from "../src/schema/validator.js";

test("canonical promotion fixture binds both measurements and scopes constraints", () => {
  const text = readFileSync("fixtures/promotion.txt", "utf8").trim();
  const pkg = compileQuery({text}, loadSchemaDirectory("schemas"));
  assert.equal(pkg.state, "sealed");
  assert.ok(verifyPackageIntegrity(pkg));
  const [size, time, report] = pkg.tasks;
  assert.match(size.objective, /artifact size/i);
  assert.match(time.objective, /build time/i);
  assert.match(report.objective, /summarize both/i);
  const sources = [size.task_id, time.task_id];
  assert.deepEqual(pkg.tasks.map(t => t.dependencies), [[], [], sources]);
  assert.deepEqual(report.inputs.filter(i => i.source.startsWith("task:")).map(i=>i.source),
    sources.map(id=>"task:"+id));
  for (const t of pkg.tasks) {
    const constraints = pkg.ir.constraints.filter(c=>t.constraints.includes(c.constraint_id)).map(c=>c.text);
    assert.ok(constraints.some(c=>/Exclude user names from every output/i.test(c)));
    assert.equal(constraints.some(c=>/Markdown/.test(c)), t === report);
  }
});
