# A06 batch 1: deterministic confusion-matrix execution and independent verification

Status of this candidate. Implemented, executed in a sandbox, not independently accepted. Native macOS ARM64 and Linux qualification, maintainer review and milestone acceptance are pending.

| Item | Scope in this batch | Implemented | Executed here | Accepted |
|---|---|---|---|---|
| A06.1 | Typed confusion-matrix operands, explicit operation identifiers, closed metric set, substitution and contradiction rejection (P01) | yes | yes (16 tests) | no |
| A06.2 | Exact rational execution, registry-template renderings, decimal policies under explicit rounding (P02) | yes | yes (14 tests) | no |
| A06.3 | Independent verifier: own textbook tables, integer-only arithmetic, interval rounding test, tamper detection (P03) | yes | yes (17 tests) | no |
| A06.4 | Dependency-aware release over the metric graph, binding digests, invalidation | yes, metric graph only | yes | no |
| A06.5 | Language-model integration | no | no | no |

Layout.
- contracts/confusion-registry.v1.json: shared versioned registry (data only).
- p01/semantic_math_compile, p02/exact_math_execution, p03/independent_math_verifier: three isolated packages. Each has its own codec.py (byte-identical across packages). No package imports another.
- fixtures/a06-fixtures.json: expected values derived by hand, plus the maintainer's observed claims.
- tests/: unittest suites (54 tests), run with discovery.
- evidence/: unit-test log, existing-oracle log, CLI integration log, measurements, measurement script.
- METHOD.md: definitions, theorem and proof sketch, assumptions, invariants, observations, non-claims, gate mapping.
- INTEGRATION.md: placement, commands, exit codes, schemas, promotion gate.
- DEPENDENCY-GAP-A06.md: dependency and gap report, defects and limitations.
- execution-log.md: exact commands and outcomes.
- SHA256SUMS: manifest of every file in this batch.

Headline results (sandbox, Python 3.12, standard library only).
- Benchmark A and benchmark B: 5 of 5 exact results each, all verified, release AUTHORIZED.
- Maintainer's observed claims: 3 of 10 correct (A: sensitivity, specificity, accuracy; B: none). Release BLOCKED, with constant-output collapse flagged for both benchmarks.
- Denominator substitution (AP for PPV, AN for NPV) reproduces Benchmark A's two wrong values exactly. See METHOD.md section 9.

Quick start from the candidate root: python3 -B -m unittest discover -s tests -p "test_*.py" -v
