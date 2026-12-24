# Promotion reconciliation

The [canonical design](CANONICAL_BUILDING.md) is preserved from pskeffington/atomic_query_compiler at 77b3b382dad987967378802e8c8b1f1f221151dca25285fdeeb34b712a5fe98b. The implementation descends from pskeffington/atomic_query_compiler_claude at a78935ad0d57b5b806a9596991fae5d6589ec795 with the M6 fixture correction and packaging changes. RELEASE_MANIFEST.json identifies the exact archived commit. BUILDING.md retains the implementation history.

| Design target | Candidate behavior |
|---|---|
| Rust workspace and embedded dashboard | TypeScript API and dashboard share a root npm lock. Standalone locked Rust verification kernel. Use ./aqc and loopback port 8787. Docker Compose and standalone Rust application remain unverified and excluded. |
| Common task schema | [M1](M1.md) uses 20 required fields including validation_status and normalized UTF-16 spans. No automatic 19-field or raw byte offset compatibility. |
| Mandatory example | fixtures/promotion.txt tests both independent measurements, their bindings to the report, global exclusion and local Markdown constraint. The separate demo compiles fixtures/demo-query.txt. |
| Proofs and benchmarks | Executable TypeScript and Rust tests. No Rattle or AnTT proof claim. [M5](M5.md) reports synthetic structural quality and offline encodings only. |
| AegisMesh | Main remains at cdefeedd2c3b21c79f4075f3268aeb4400d10990fd6333f28394d9d9257d4ac8. The [P04 candidate](https://github.com/pskeffington/aegis_mesh/tree/642f9c435b06cff80f034c76f2ce4ac1bed5a041c9f6176cf48417a73acd139b) adds migration 009. Retain proposal-only semantics, trusted manifest, signed evidence and independent admission requirements. Follow [the offline crosswalk](M5.md). No scheduler, controller access or live provider authorization ships. |

Promoted from [source commit](https://github.com/pskeffington/atomic_query_compiler_claude/commit/76b64db4acf8db3d05e57943c7c2f29fffde62c8) after archive validation. Canonical changes add the gated release job, this reconciliation, private release limitation and evidence. The original design is preserved verbatim in CANONICAL_BUILDING.md.

Linux Python 3.12.16, SQLite 3.55.0 and Node 24.24.0 passed [P04 checks](https://github.com/pskeffington/aegis_mesh/tree/8a9b3625be028127851f3e0f39d0c2710d68502c9b11604791ed42b133664066/contracts/aqc) with migrations 001–009. Upstream check.py passed schema, isolation, dependency and manifest guards. Upstream blocked.mjs rejected 14 ambiguous and 14 conflicting projections. AQC p04_crosswalk.py matched 84 dependencies across 168 sealed packages and rejected 280 grant probes without manifests. Offline checks only. The signed manifest remains an independent operator responsibility.
