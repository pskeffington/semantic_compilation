# Acceptance gates

All gates require exact revision, commands, environment, logs, failures and artifact hashes. Unexecuted checks are NOT VERIFIED.

- G00: source inventory complete; license notices retained; secret scan and manual sensitive-data review; no unexplained duplicate files.
- G01: clean locked builds; inherited tests pass without weakening; missing dependencies resolved; no unexplained baseline regressions.
- G02: schemas resolve offline; valid DAGs accepted; cycles, dangling edges, invalid types and digest mutations rejected; canonical serialization repeatable.
- G03: mandatory context retained or compilation abstains; evidence provenance and trust boundaries preserved; no silent truncation.
- G04: explicit formal assumptions and supported fragment; semantic preservation proof or counterexample; independent executable oracle; adversarial tests for ambiguity, arithmetic, contradictory constraints and injection. No universal natural-language correctness claim.
- G05: P02/P03 contract fixtures agree on versions, digests and errors; P01 cannot authorize final release.
- G06: native macOS ARM64 builds/tests and Apple Intelligence integration; direct versus compiler-assisted inference benchmark with frozen cases, correctness and latency; token estimates labeled.
- G07: independent security, licensing and correctness review; clean archive reproducibility and SHA-256 manifest; maintainer acceptance.

Failure blocks promotion. Preserve last accepted checkpoint. Historical source results do not establish destination qualification.

Linux qualification is deferred for the current Apple-first research track by maintainer direction on 2026-12-24. No Linux compatibility claim is authorized without separate evidence. All other gates remain unchanged.
