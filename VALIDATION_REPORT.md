# M0 reproducible developer build

Verified on 2026-12-20 at [84befb0](https://github.com/pskeffington/atomic_query_compiler_claude/commit/84befb0499c3c08a6f04f272f988fe7c53948b7e). Both jobs used fresh checkouts and ran `./aqc verify` with exit code 0, followed by `git diff --exit-code` with exit code 0.

| Runner | Observed platform | Evidence |
|---|---|---|
| ubuntu-24.04 | Linux x86_64 | [Job log](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50663815257/job/156332331031) |
| macos-15 | Darwin arm64 | [Job log](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50663815257/job/156332330618) |

Both jobs used Node 24.24.0, npm 11.21.3, Rust 1.85.1, Python 3.12 and Playwright 1.62.0. The [pull request run](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50663829229) also passed on both runners.

Each job installed locked dependencies, compiled the TypeScript API and dashboard, built the Rust kernel in release mode, checked rustfmt and Clippy, and passed four Node tests including schema checks, one Rust vector test, 16 demo checks and the light and dark dashboard acceptance suite. HTTP smoke checks covered health, readiness, capabilities and the dashboard. Mock integrations do not verify external providers. This closes M0 only.

Repeat with the [local instructions](README.md) or the M0 validation workflow. The workflow retains logs and browser results as artifacts for 14 days.

## M1 contract and compiler correctness

On 2026-12-20 [PR #4](https://github.com/pskeffington/atomic_query_compiler_claude/pull/4) at head [2fe1e80](https://github.com/pskeffington/atomic_query_compiler_claude/commit/2fe1e80116be74bf1383485c6bebec3a83004d26) passed [both clean-checkout jobs](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50665246986). Each ran `./aqc verify` and `git diff --exit-code` with exit code 0 using Node 24.24.0, npm 11.21.3 and Rust 1.85.1.

| Platform | Node | Rust | Demo | Dashboard |
|---|---:|---:|---:|---:|
| [Ubuntu 24.04 x86_64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50665246986/job/156336836006) | 12/12 | 2/2 | 16/16 | 30/30 |
| [macOS 15 arm64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50665246986/job/156336835778) | 12/12 | 2/2 | 16/16 | 30/30 |

The [contract and compiler checks](M1.md) cover 40 shared raw task cases, 1,024 ordered DAGs, five binding kinds, deterministic replay, edited inputs, corrupted references, Unicode boundaries, quoted commands, provider omissions and unresolved conflicts. These counts describe fixtures inside the tests. The contract is the Claude repository's v1.0.0 schema. External provider compatibility and general semantic accuracy remain outside this verification.

## M2 security and integrity

On 2026-12-20 [PR #5](https://github.com/pskeffington/atomic_query_compiler_claude/pull/5) at [18f76a0](https://github.com/pskeffington/atomic_query_compiler_claude/commit/18f76a0ead9a987bebfbf57e0fcf7168afcdbb98) passed [both clean-checkout jobs](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50667978399). Each ran `./aqc verify` and `git diff --exit-code` with exit code 0 using Node 24.24.0, npm 11.21.3 and Rust 1.85.1.

| Platform | Node | Rust | Demo | Dashboard |
|---|---:|---:|---:|---:|
| [Ubuntu 24.04 x86_64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50667978399/job/156345316389) | 19/19 | 3/3 | 16/16 | 30/30 |
| [macOS 15 arm64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50667978399/job/156345316133) | 19/19 | 3/3 | 16/16 | 30/30 |

The [M2 security suite](tests/security.test.ts) exercises seven render profiles, malformed data, cumulative budgets, provider body limits, edit revalidation, response shapes, tamper rejection and log minimization. Existing compiler tests cover cycles and quarantined content. Five shared canonicalization and SHA-256 vectors passed in TypeScript and Rust, including nested package digest omission.

[Scope and limits](M2.md) include local-only use, mock integrations and a trusted digest reference. These tests do not establish immunity to prompt injection, authenticate the package author or certify an externally exposed deployment.

## M3 dashboard and persistence

On 2026-12-20 [PR #6](https://github.com/pskeffington/atomic_query_compiler_claude/pull/6) at [78a87a5](https://github.com/pskeffington/atomic_query_compiler_claude/commit/78a87a565baeed4033ecf21910143c9b4baa3083) passed [both clean-checkout jobs](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50694724623). Each ran `./aqc verify` and `git diff --exit-code` with exit code 0 using Node 24.24.0, npm 11.21.3 and Rust 1.85.1.

| Platform and test log | Node | Rust | Offline demo | Dashboard |
|---|---:|---:|---:|---:|
| [Ubuntu 24.04 x86_64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50694724623/job/156429796257) | 20/20 | 3/3 | 16/16 | 50/50 |
| [macOS 15 arm64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50694724623/job/156429795911) | 20/20 | 3/3 | 16/16 | 50/50 |

Selected checks from both logs

- PASS SQLite survives restart, rejects stale writes and exports the selected revision
- PASS light and dark · keyboard source to task, descendants pending, download matches selected digest
- PASS light and dark · prior revision read only, history restores latest edit, blocked history review
- PASS light and dark · structural accessibility audit, sampled contrast and 390px mobile layout

The [disk-backed test](tests/persistence.test.ts) also confirms that migration state survives reopening, cross-query revision selection fails, and a failed audit write rolls back its compilation. The [browser tests](tests/acceptance/dashboard_check.py) exercise a local API with no external model calls. See [M3 operating notes](M3.md) for retention, restart scope and accessibility limits.

## M4 AegisMesh integration

On 2026-12-20 [PR #7](https://github.com/pskeffington/atomic_query_compiler_claude/pull/7) at [a48f806](https://github.com/pskeffington/atomic_query_compiler_claude/commit/a48f80688568f5be2d6aae6b2b5a2768e7c964da) passed [both clean-checkout jobs](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50696186235). Each ran `./aqc verify` and `git diff --exit-code` with exit code 0 using Node 24.24.0, npm 11.21.3 and Rust 1.85.1.

| Platform and test log | Node | Rust | Demo | Dashboard |
|---|---:|---:|---:|---:|
| [Ubuntu 24.04 x86_64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50696186235/job/156434385586) | 24/24 | 3/3 | 16/16 | 54/54 |
| [macOS 15 arm64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50696186235/job/156434385263) | 24/24 | 3/3 | 16/16 | 54/54 |

The [v1 crosswalk](M4.md) references [AegisMesh main at cdefeedd](https://github.com/pskeffington/aegis_mesh/tree/cdefeedd2c3b21c79f4075f3268aeb4400d10990fd6333f28394d9d9257d4ac8). The [synthetic fixture](fixtures/aegismesh-v1.json) and [harness](tests/aegismesh.test.ts) verify advisory resources, capability status, independent review, stale and altered proposal rejection, exact replay, bounded retry after known non-delivery and no automatic retry after a lost acknowledgment. The mock returned HTTP 202 pending_authorization. Both browser themes verified current proposal downloads and suppressed historical submissions.

M4 closes at mock scope. Live controller acceptance, deployed routes, real authorization and durable reconciliation remain unverified. AQC received no controller credentials and performed no reservation or dispatch.

## M5 comparative evaluation

[PR #8 validation](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50697750069) ran `./aqc verify` on 7e5e9fe497e832bdeff13ab52cfb856aaaa92d87 from head 39283c06ccf8d0df90a03aeefa9db416f0c41a41. Node 24.24.0, npm 11.21.3, Rust 1.85.1. Both native jobs passed installation, builds, 3 Rust tests, 27 Node tests, 16 demo checks, [benchmark gates](M5.md), service probes and 54 browser checks. Per-case JSON is in the 14-day Actions artifacts. Committed summaries include the corpus and rubric hashes.

| Runner | Summary | minimum_tokens p50 / p95 (ms) | Worker peak MiB |
|---|---|---|---|
| [linux x64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50697750069/job/156439381924) | [JSON](evidence/m5/linux-x64.json) | 10.4392 / 34.3217 | 121.74 |
| [darwin arm64](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50697750069/job/156439382165) | [JSON](evidence/m5/darwin-arm64.json) | 5.6718 / 20.1917 | 126.02 |

Both platforms returned identical token totals and 28/28 passing cases per compiled variant. Raw input alone was much smaller. For example, Claude rendering with cl100k_base counted 583 raw, 14,625 decomposed and 13,612 minimum_tokens. The table reports worst-case savings across four renderer and encoding pairs relative to decomposition.

| Profile | Full corpus % | Without long-context % | Full corpus gate |
|---|---:|---:|---|
| balanced | 5.88 | 0 | accepted |
| minimum_tokens | 6.892 | 1.181 | accepted |
| maximum_fidelity | 2.872 | -3.641 | accepted |
| maximum_parallelization | 5.88 | 0 | accepted |
| scientific_research | -3.98 | -11.834 | no_gain |
| software_engineering | 2.12 | -4.552 | accepted |
| formal_verification | -2.137 | -9.65 | no_gain |

No profile cleared 2% without the repeated-context case. Keep the default unchanged. The initial local mutation test exposed a mislabeled provenance failure, corrected before CI.

### P04 crosswalk

Linux Python 3.12.16 and SQLite 3.55.0 passed the [upstream fixture check](https://github.com/pskeffington/aegis_mesh/blob/642f9c435b06cff80f034c76f2ce4ac1bed5a041c9f6176cf48417a73acd139b/contracts/aqc/check.py) and the [AQC projection check](tests/acceptance/p04_crosswalk.py) using M5 head 39283c06ccf8d0df90a03aeefa9db416f0c41a41 and the pinned migrations. The in-memory database held 168 sealed packages, 280 tasks and 84 dependency rows. All 280 incomplete grant probes hit the specific manifest-required trigger. No approval, queue entry, manifest or attempt was created. These additional SQLite checks ran on Linux only. Native CI on both platforms exercised the TypeScript projections including 28 invalid cases. No deployed integration or signed execution was tested.

## M6 source validation

[Native verification](https://github.com/pskeffington/atomic_query_compiler_claude/actions/runs/50700287520) of 76b64db4acf8db3d05e57943c7c2f29fffde62c8 produced identical ZIP SHA-256 `af886fcb856256ccd5e601cdcc388d15817e8eca7a55df72b83b0c1442bdcf24` on Ubuntu 24.04 x86_64 and macOS 15 arm64. Both extracted copies passed checksum, mutation rejection, inventory, installation, build, format, Clippy, 3 Rust tests, 28 Node tests including the canonical fixture, 16 demo checks, the M5 benchmark, service probes and 54 browser checks via scripts/verify-release.sh (exit 0). Node 24.24.0, npm 11.21.3 and Rust 1.85.1. No live provider, controller or formal proof checks.

Initial archive checks refused five tracked Finder metadata files. All five were removed before the successful runs. The release job compares both canonical ZIPs and verifies their revisions before tagging. Final evidence is attached to the private prerelease.

Linux Python 3.12.16, SQLite 3.55.0 and Node 24.24.0 passed [P04 checks](https://github.com/pskeffington/aegis_mesh/tree/8a9b3625be028127851f3e0f39d0c2710d68502c9b11604791ed42b133664066/contracts/aqc) with migrations 001–009. Upstream check.py passed schema, isolation, dependency and manifest guards. Upstream blocked.mjs rejected 14 ambiguous and 14 conflicting projections. AQC p04_crosswalk.py matched 84 dependencies across 168 sealed packages and rejected 280 grant probes without manifests. Offline checks only. The signed manifest remains an independent operator responsibility.

## M6 promotion

[Native verification](https://github.com/pskeffington/atomic_query_compiler/actions/runs/50701161653) of 884d0f554f7e087f14102cd0d6a7118e4aae4945ab4b544053911deb9d520fa8 produced identical ZIP SHA-256 `67caa94602bbd92dc1e1ce391ea1180af61a0e909d5200f49b38e64e2b8ab1c6` on Ubuntu 24.04 x86_64 and macOS 15 arm64. Both extracted copies passed checksum, mutation rejection, inventory, installation, build, format, Clippy, 3 Rust tests, 28 Node tests including the canonical fixture, 16 demo checks, the M5 benchmark, service probes and 54 browser checks via scripts/verify-release.sh (exit 0). Node 24.24.0, npm 11.21.3 and Rust 1.85.1. No live provider, controller or formal proof checks.

[Source PR #9](https://github.com/pskeffington/atomic_query_compiler_claude/pull/9) removed five tracked Finder metadata files rejected by packaging. [Canonical PR #1](https://github.com/pskeffington/atomic_query_compiler/pull/1) corrected checkout of 64-character revisions by fetching the event ref into a SHA-256 repository and verifying its exact commit. Both native suites passed before and after promotion.

The [private prerelease](https://github.com/pskeffington/atomic_query_compiler/releases/tag/v0.1.0-rc.1) has ten assets including the ZIP, checksum, manifest, CycloneDX SBOM and both sets of validation logs, benchmark and browser results. Tag v0.1.0-rc.1 resolves to the verified promotion commit above. M6 closes for this candidate. Licensing remains provisional pending confirmation before public distribution.
