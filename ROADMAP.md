# P01 construction roadmap

2026-12-24. Partial source recovery; publication authorized for programmatic work excluding secrets and secure data.

| Gate | Deliverable | Dependency | Status |
|---|---|---|---|
| M00 | Source recovery, provenance, license and dependency inventory | None | IN PROGRESS |
| M01 | Reproducible compiler baseline and inherited regressions | M00 | NOT STARTED |
| M02 | Typed semantic IR, DAG and canonical package | M01 | NOT STARTED |
| M03 | Context preservation and bounded compaction | M02 | NOT STARTED |
| M04 | Formal semantics, counterexamples and independent oracle | M02, M03 | NOT STARTED |
| M05 | Versioned P02/P03 interfaces | M04 | NOT STARTED |
| M06 | Native macOS ARM64 and Apple Intelligence qualification | M05 | NOT STARTED |
| M07 | Research release | M06 | NOT STARTED |

Active pass M00-P02: recover missing imports, schemas, lockfiles, fixtures and tests; reconcile supplemental implementations. Claude may develop isolated semantic-core candidates and mathematical tests concurrently, but integration requires M01 acceptance. Maintainer owns acceptance. Independent security and verification review remain separate. See GATES.md and DEVELOPMENT.md.

M00-P02 batch: recover compiler codegen, optimization, inherited structural verification helpers, graph/schema tests and locked build configuration. Remaining: config paths and model profiles, referenced schemas/fixtures, import closure, clean build and regression execution. Inherited verification helpers are P01 structural checks, not independent P03 release authority.

M00-P02 configuration batch: recover root locator and model profile data; adapt package identity and preserve legacy root override. Remaining: referenced schemas, fixtures, regression tests, import closure and clean build. Runtime qualification pending.

M00-P02 semantic object schema batch: recovered 12 inherited schemas from pinned source ref. JSON parsing checked; reference closure, remaining schemas, fixtures and runtime qualification pending.

## Active Apple-first research track (2026-12-24)

Maintainer decision: Linux qualification is DEFERRED and is not a prerequisite for the current macOS research track. Preserve Linux source and historical evidence. Existing correctness, provenance and independent release gates remain in force.

| Pass | Deliverable | Status |
|---|---|---|
| A04 | FM Chat connectivity and sealed package diagnostic | Observed PASS; tracked-revision reproduction pending |
| A05 | FM Chat → P01 → Apple system inference → response; preserve diagnostic mode | IN PROGRESS; opt-in mode implemented, native tests pending |
| A06 | Capability-aware deterministic routing and independent result checks | NOT STARTED |
| A07 | Frozen research-task benchmark: correctness, latency, context and reproducibility | NOT STARTED |

A05 acceptance requires native macOS smoke tests, explicit upstream model selection, no recursive routing, clear unverified output labels and preserved A04 behavior. No formal M00–M07 gate is advanced by this prioritization. Linux portability is a separate future qualification track.
