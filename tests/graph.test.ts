import { test } from "node:test";
import assert from "node:assert/strict";
import { layeredTopologicalSort, transitiveReduction, type Edge } from "../src/verification/kernel.js";
import { eliminateRedundancy } from "../src/compiler/decomposition/decompose.js";
import { compartmentalizeContext } from "../src/compiler/optimization/passes.js";
import type { CompilerState } from "../src/compiler/state.js";

test("all 1024 ordered five-node DAGs match independent edge deletion searches", () => {
  const nodes = [..."abcde"];
  const candidates = nodes.flatMap((u, i) => nodes.slice(i + 1).map(v => [u, v] as Edge));
  for (let mask = 0; mask < 1024; mask++) {
    const edges = candidates.filter((_, i) => mask & (1 << i)).reverse();
    const removed = edges.filter(edge => {
      const seen = new Set([edge[0]]);
      for (const u of seen) for (const e of edges) if (e !== edge && e[0] === u) seen.add(e[1]);
      return seen.has(edge[1]);
    });
    const result = transitiveReduction(nodes, edges);
    assert.deepEqual(result.removed, removed);
    assert.deepEqual(result.kept, edges.filter(e => !removed.includes(e)));
    assert.deepEqual(layeredTopologicalSort([...nodes].reverse(), result.kept), layeredTopologicalSort(nodes, edges));
  }
});

test("edge identity handles embedded separators and rejects invalid DAGs", () => {
  assert.ok(layeredTopologicalSort(["a", "b\0c", "a\0b", "c"], [["a", "b\0c"], ["a\0b", "c"]]).ok);
  assert.throws(() => transitiveReduction(["a","b"], [["a","b"],["b","a"]]), /cycle/);
  assert.throws(() => transitiveReduction(["a","b"], [["a","b"],["a","b"]]), /duplicate_edge/);
});

test("a report retains both inputs when one producer consumes the other", () => {
  for (const kind of ["artifact_flow", "user_edit", "explicit_order", "intent_order", "decomposition_order"]) {
    const state = {
      constraints: [], contexts: [], requirements: [],
      profile: { transitive_reduction: true, merge_threshold: 1 },
      tasks: ["a","b","c"].map(task_id => ({ task_id, category: task_id, objective: task_id, source_requirement_ids: [] })),
      dependencies: [["a","b"],["b","c"],["a","c"]].map(([from_task_id, to_task_id]) => ({ from_task_id, to_task_id, kind })),
    } as unknown as CompilerState;
    const changes = eliminateRedundancy(state);
    compartmentalizeContext(state);
    assert.deepEqual(state.tasks[2].inputs.map(i => i.source), ["task:a","task:b"]);
    assert.deepEqual(state.parallelGroups, [["a"],["b"],["c"]]);
    assert.deepEqual(changes.map(c => c.op), ["binding_preserved"]);
  }
});
