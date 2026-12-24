import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { transitiveReduction } = await import(pathToFileURL(resolve(process.argv[2] ?? "dist/src/verification/kernel.js")).href);
const nodes = Array.from({ length: 32 }, (_, i) => String(i));
const edges = nodes.flatMap((u, i) => nodes.slice(i + 1).map(v => [u, v]));
const times = [];
for (let i = -3; i < 30; i++) {
  const start = performance.now();
  const { kept, removed } = transitiveReduction(nodes, edges);
  const elapsed = performance.now() - start;
  if (kept.length !== 31 || removed.length !== 465) throw Error("invalid reduction");
  if (i >= 0) times.push(elapsed);
}
times.sort((a,b) => a-b);
console.log({ node: process.version, p50_ms: times[14], p95_ms: times[28] });
