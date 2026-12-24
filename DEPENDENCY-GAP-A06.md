# A06 batch 1: dependency and gap report

Baseline. Supplied archives under /mnt/project (semantic_compilation2 is the most complete). No Git operations, no network, no native hardware.

## Findings

- G-49 (open). The "existing mathematical operation contracts" are the arithmetic fragment PRIME, ISQRT and MOD (formal-semantics.md sections 2 to 5, reference_oracle.py, cases.json). The supplied sources contain no metric or confusion-matrix operation. The metric contract was therefore created as a new versioned extension, aqc-math-confusion/1.0.0. The maintainer should confirm that this is the intended extension point.
- G-50 (open, layout). test_reference_oracle.py loads fixtures/cases.json relative to its own directory, while the supplied archive places cases.json at the root. It was run in a scratch layout with a byte-identical copy at fixtures/cases.json (SHA-256 6e458087...). This repeats G-46.
- G-51 (blocked, not required). integrations/apple/gateway.py and adapter.py are absent. Only a CPython 3.15 bytecode cache survives. Not used by this batch.
- G-52 (not verified here). Native results reported by the maintainer (TypeScript compiler regression 31/31, mathematical reference 5/5, Apple gateway 3/3, and the two post-remediation benchmark runs) are not supplied as raw logs. The benchmark values were used as data in the claims fixture and were not reproduced.
- G-53 (blocked). The inherited TypeScript suites were not executed. No TypeScript file changed in this batch. Native qualification remains maintainer-owned.
- G-54 (static check not run). pyflakes is not installed and cannot be installed without network access.
- G-55 (open, contract). The metric extension's count bound L = floor((2^53 - 1)/4) is tighter than the existing oracle's per-literal bound (2^53 - 1). The tighter bound is deliberate: it keeps every derived total inside the safe-integer range. Owners should confirm it.

## Defects found and resolved in this batch

- D-A06-01 (resolved in candidate). With four counts at the I-JSON limit, derived totals exceeded 2^53 - 1. Canonical encoding then raised LIMIT_EXCEEDED inside verify_report, outside its rejection handling, so the verifier raised instead of returning a blocked record. Two changes resolve it: the count bound is now L = 2251799813685247, and both verify_report and verify_claims wrap their whole bodies to fail closed. Regression tests: test_out_of_range_reports_are_blocked_without_uncaught_exceptions and test_maximal_admissible_counts_verify_exactly.

## Remaining defects and limitations

- A06.5 is not started. There is no mocked inference interface and no deterministic renderer for model narration.
- The DAG is the fixed confusion-matrix metric graph. General graphs and the integer, modular, primality, integer square root and descriptive-statistics operations are deferred.
- The claim parser accepts decimal, exact and undefined forms only, with PERCENT or FRACTION units.
- Registry digests are recomputed on each call. Verification latency is therefore higher than necessary (about 2 ms median). Caching is a planned optimization.
- The shared registry is a common-mode dependency. P03 mitigates this with independent textbook tables and a registry-consistency check, and a tamper test shows that a corrupted registry blocks release.
- The codec is duplicated byte-identically in each package. This is deliberate, to keep the packages isolated, and a test enforces identity.
- Sandbox timings are environment-specific and are not native qualification.
