# Claude AQC build and graph checks

Use Node 24.24.0 for the measurements below. The manifest requires Node >=22.13.0.
The development path is `npm ci`, `npm run build`, `npm test`, then `npm run demo`.
The build compiles the service and dashboard and copies dashboard assets.
## Linux validation

Tested fc43a49 plus the registry-generated npm lockfile (SHA-256 37631f4fc718c303211d25e5ed50585c46e284799de8942d29658bdaead86efc) on Linux x86_64 with Node 24.24.0 and npm 11.21.3. Each command below exited 0.

- `npm ci --no-audit` and separately `npm ci --offline` with a warm cache
- `npm run build` for both TypeScript projects, then `npm test` (3/3) and `npm run demo` (16/16, mock integrations)
- With `AQC_DB_PATH=:memory: node dist/src/api/main.js` running, `python tests/acceptance/dashboard_check.py` (30/30). Playwright used Chromium 158.0.8127.0 from @sparticuz/chromium via a temporary browser path after the default download returned 403.
- In verification/rust-kernel with Rust 1.85.1, `cargo build --release --locked` and `cargo test --locked` (1/1)

The [M0 report](VALIDATION_REPORT.md) supersedes this local baseline with hosted Linux and Apple Silicon results.

## M1 isolated verification

From the root of a clean working copy with no dist directory, run the following.
This uses Node's experimental transform without type checking. Only generated JS goes into dist.

```sh
set -e
node --input-type=module <<'EOF'
import {stripTypeScriptTypes} from 'node:module';
import fs from 'node:fs';
for (const p of fs.globSync('{src,tests}/**/*.ts')) {fs.mkdirSync('dist/'+p.slice(0,p.lastIndexOf('/')),{recursive:true});fs.writeFileSync('dist/'+p.replace(/ts$/,'js'),stripTypeScriptTypes(fs.readFileSync(p,'utf8'),{mode:'transform'}))}
EOF
node --test dist/tests/graph.test.js
git show c6e51c69ed5cb0f21a6ed280c1fc3b2528a72c63:src/verification/kernel.ts > dist/baseline.ts
node scripts/benchmark-graph.mjs dist/baseline.ts
node scripts/benchmark-graph.mjs
```

Linux x86_64, Node 24.24.0, npm 11.21.3. Base c6e51c6 plus this patch.
Node transform, tests and benchmarks exited 0 using GitHub-fetched sources and old.ts for the baseline. Git show requires a checkout containing the base commit. The initial missing-lockfile error was resolved in the Linux run above. Three tests passed including all 1024 subsets of forward edges on five ordered nodes and all five dependency kinds.

| Complete 32-node DAG, 496 edges | p50 ms | p95 ms |
|---|---:|---:|
| Base | 92.813 | 119.513 |
| Patched | 0.497 | 4.823 |

First paired local run, three warmups and 30 calls each, nearest-rank percentiles. Both retained 31 edges in isolation. Timings exclude parsing, input generation, persistence and provider calls.

## Why the compiler retains edges

[NetworkX DAG reduction](https://networkx.org/documentation/stable/reference/algorithms/generated/networkx.algorithms.dag.transitive_reduction.html) concerns reachability. A report consuming A and B still needs A when B also depends on A. The context pass turns every incoming edge into a task input. Keep reduction diagnostic until scheduling and data bindings have separate representations.

Traverse paths of length two or more once per branching source instead of rebuilding all-pairs reachability per edge. In a DAG these paths cannot revisit the source. For B branching sources traversal costs O(B(V+E)) plus validation and sorting, using O(V+E) auxiliary space.
