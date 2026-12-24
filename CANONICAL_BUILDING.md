# Building the Atomic Query Compiler

At baseline `b63b9a2`, this repository contains a title-only README. The graph check below runs today with Python 3.9+. The application build commands are acceptance targets for the first implementation. No Rust workspace, dashboard, Rattle proofs or controller integration shipped with this guide.

## Architecture decisions

Compile a request into a reviewable proposal. The [AegisMesh controller](https://github.com/pskeffington/aegis_mesh/blob/main/docs/ARCHITECTURE.md) owns policy, routing, resource admission and execution. AQC never reserves capacity or runs generated instructions. No controller credentials, GPU or provider keys are required for the baseline.

| Reference implementation | Decision for AQC |
| --- | --- |
| [LLMCompiler parser](https://github.com/SqueezeAILab/LLMCompiler/blob/main/src/llm_compiler/output_parser.py) | Resolve explicit references to upstream outputs. Require named producer IDs and output paths. Avoid assuming all earlier tasks are dependencies. |
| [JARVIS planner](https://github.com/microsoft/JARVIS/blob/main/hugginggpt/server/awesome_chat.py) | Separate task extraction from model selection. Emit capability requirements and keep unknown support unverified. |
| [LLMLingua compressor](https://github.com/microsoft/LLMLingua/blob/main/llmlingua/prompt_compressor.py) | Budget context per task. Deduplicate exact matches first. Protect instructions, constraints, quantities and cited source spans from lossy compression. |
| [DSPy](https://github.com/stanfordnlp/dspy) | Compare changes on frozen examples with independent quality measures. |
| [LoopForge Studio](https://github.com/tahaontech/forgeloop/tree/master/apps/studio) | Keep editable drafts separate from immutable validated revisions. Reject cycles in AQC. |

## Implementation order

1. **Contracts first.** Create a Cargo workspace with objects, compiler and API crates. Freeze AtomicTaskContractV1 in `schemas/atomic-task.v1.schema.json` using Draft 2020-12. Preserve the shared 19 fields and version 1.0.0. Reject unknown task and estimate fields. Require all four estimate keys, allowing null. Validate raw JSON before Serde conversion so missing keys remain distinct from null. Test identical fixtures against both validators.
2. **Parse once.** Retain original UTF-8 bytes, SHA-256 and half-open byte spans. Extract requirements, scoped constraints and context into a query-scoped registry. Split explicit lists and independent deliverables. Preserve quoted text. Mark ambiguous references for review. Record each of the 19 planned passes as completed, skipped or failed with actual changes and diagnostics. An optional model can propose structure under configured policy. Validate its output through the same checks.
3. **Build one graph.** Each task lists prerequisite IDs in `dependencies`. Derive package edges from prerequisite to dependent. Reject mismatches on import. Check IDs, references, duplicate edges and cycles before export. Compute deterministic ready groups with sorted IDs. Keep output bindings in task inputs. Never discard a binding just because its ordering edge is transitively implied. Groups indicate possible parallelism only.
4. **Render and validate.** Resolve only relevant context for each task. Render objective, constraints, inputs, output contract and acceptance checks per provider. If required content exceeds budget, report the shortfall. Treat imported context as data. Validate mandatory coverage, scoped constraints, source spans and bindings. Flag unresolved material ambiguity. Structural coverage alone cannot establish semantic fidelity.
5. **Package.** Set `authority_status` to `proposed_workload_only`. For the proposed digest profile, omit `package_sha256`, serialize remaining fields with RFC 8785 and hash UTF-8 bytes with SHA-256. Reject incompatible number ranges. Record the profile in compatibility metadata. Migrate the earlier empty-string digest convention explicitly. A digest grants no authority. Keep external routes provisional until verified against controller fixtures.
6. **Serve.** Use SQLite for standalone revisions. Expose health, readiness, capabilities, query creation and retrieval, compile, validate, objects, tasks, graph, validation and export. Serve a TypeScript dashboard with source-to-task highlighting, dependency editing, provider previews and diagnostic links. Add a revision edit operation with optimistic concurrency. Edits invalidate affected tasks, descendants, old validations and the package digest. Keep prior revisions immutable.
7. **Verify.** Use executable Rust checks throughout. Add Rattle and AnTT only against a pinned working toolchain. Record actual proof logs and scope. Distinguish unavailable verification from a passing proof.

## First end-to-end fixture

> Measure artifact size and measure build time independently. Then summarize both in a Markdown report. Exclude user names from every output.

Expect two independent measurements followed by a report consuming both results. The exclusion applies to all three tasks. Markdown applies to the report. Compilation emits proposals without performing measurements. Test the parser separately from this graph-only oracle.

```bash
python3 - <<'PY'
from graphlib import TopologicalSorter, CycleError

def levels(rows):
    graph = dict(rows)
    if len(graph) != len(rows):
        raise ValueError("duplicate ID")
    for name, deps in rows:
        if len(set(deps)) != len(deps) or set(deps) - graph.keys():
            raise ValueError("duplicate or dangling dependency")
    sorter = TopologicalSorter(graph)
    sorter.prepare()
    groups = []
    while sorter.is_active():
        ready = sorted(sorter.get_ready())
        groups.append(ready)
        sorter.done(*ready)
    return groups

rows = [('report',['size','time']), ('time',[]), ('size',[])]
expected = [['size','time'],['report']]
for case in (rows, rows[::-1]):
    if levels(case) != expected:
        raise RuntimeError("unexpected order")
for case in (rows + rows[:1], [('a',['b'])], [('a',['a'])],
             [('a',['b']),('b',['a'])], [('a',[]),('b',['a','a'])]):
    try:
        levels(case)
    except (ValueError, CycleError):
        continue
    raise RuntimeError("invalid graph accepted")
print("PASS 2 order checks and 5 rejection checks")
PY
```

## Build and run once application sources land

Run from the repository root on Linux or Apple Silicon macOS. Pin Rust in `rust-toolchain.toml`, Node in `dashboard/.nvmrc` and check in Cargo and npm lockfiles. Bootstrap must verify versions and install locked dependencies. Build dashboard assets before embedding them in the API binary.

```bash
set -eu
test -f Cargo.toml && test -f Cargo.lock || { echo "Missing Rust workspace or lockfile"; exit 1; }
test -f dashboard/package-lock.json
./scripts/bootstrap.sh
./scripts/build.sh
./scripts/test.sh
./scripts/benchmark.sh
./scripts/start.sh
trap './scripts/stop.sh' EXIT
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/ready
```

Start must return after bounded readiness polling and bind loopback by default. Verify the dashboard at `http://127.0.0.1:8080/` during the automated smoke test. The script above stops the service on shell exit. For interactive use run start and stop separately. Provide Docker Compose as a second path with the same fixture and health checks.

Build script requirements include `npm --prefix dashboard ci` during bootstrap, `npm --prefix dashboard run build`, then `cargo build --workspace --locked --release`. Test with `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`, `cargo test --workspace --locked`, dashboard tests and API smoke tests. Propagate failures.

## Comparative and release gates

Run Claude and Gemini candidates against identical held-out inputs, provider settings and tokenizer versions. Compare raw prompting, unoptimized decomposition and optimized compilation. Reject missing mandatory requirements, changed constraints, invented objectives, invalid references and unauthorized side effects. Include single-task controls, conflicting requirements, Unicode, oversized context, edits and deterministic replay. Compare total rendered tokens across all tasks including repeated context, measured quality and p50/p95 compilation time. Report estimates separately. Select cheaper variants only after quality gates pass.

Package source, scripts, schemas, migrations, lockfiles, fixtures, container definitions and documentation. Include RELEASE_MANIFEST.json, RELEASE_NOTES.md, SBOM.cdx.json and VALIDATION_REPORT.md. Record revision, tool versions, platform, component status, commands, exit codes, limitations and file sizes and SHA-256 values excluding the manifest itself. Write an external ZIP checksum. Extract the final ZIP into a clean directory, run `./scripts/verify-release.sh`, rebuild, start and compile the fixture. Preserve final archive test evidence externally keyed by ZIP digest. Any archive change requires a new check. Mark unexecuted gates unverified.
