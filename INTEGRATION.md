# Integration instructions (A06 batch 1)

Placement. Copy this directory to candidates/a06-deterministic-math/ in the repository root. No existing file is modified. The registry is contracts/confusion-registry.v1.json. The existing reference_oracle.py and its tests are read only by the optional cross-check test.

Packages. Three isolated packages communicate only through JSON documents:
- p01/semantic_math_compile (P01): request -> source record + compiled specification.
- p02/exact_math_execution (P02): specification -> execution report.
- p03/independent_math_verifier (P03): source record + specification + report -> verification record, or claims -> claim record. P03 is the only release authority in this batch; P01 and P02 never authorize release.

Run from the candidate root (Python 3.12 or later; standard library only):

    python3 -B -m unittest discover -s tests -p "test_*.py" -v
    sh evidence/run_cli_integration.sh /tmp/a06-run
    python3 -B evidence/measure_a06.py

Command-line steps:

    cd p01 && python3 -B -m semantic_math_compile --request request.json --out-dir OUT
    cd p02 && python3 -B -m exact_math_execution execute --spec OUT/spec.json --out OUT/report.json
    cd p03 && python3 -B -m independent_math_verifier verify --source OUT/source-record.json --spec OUT/spec.json --report OUT/report.json --out OUT/record.json

Exit codes: P01 and P02 return 2 on rejection with a canonical JSON reason on stdout. P03 returns 0 when AUTHORIZED, 3 when BLOCKED and 2 on input rejection. Release gates should treat any nonzero code as blocking.

Document schemas (all new; no existing wire identifier changed):
- semantic-compilation.math-request/1 (input to P01)
- semantic-compilation.math-source-record/1 (immutable bound inputs; P03 input)
- semantic-compilation.math-spec/1 (P01 output, P02 input)
- semantic-compilation.math-report/1 (P02 output, P03 input)
- semantic-compilation.math-verification/1 and semantic-compilation.math-claim-verification/1 (P03 outputs)
- semantic-compilation.math-claims/1 (structured numeric claims, for example from a model)
- semantic-compilation.math-registry/1 (shared versioned contract, aqc-math-confusion/1.0.0)

Canonical encoding: sorted keys by UTF-16 code units, no insignificant whitespace, integers inside the safe range, and no floats. It matches the existing oracle canonical_text on the sampled domain (test_canonical_encoding_agrees_with_the_existing_reference_oracle).

Gate for promotion. This candidate may be promoted only after M01 acceptance, as ROADMAP.md requires. Before promotion the maintainer should: run the commands above on native macOS ARM64 and Linux; reconcile the registry bound L = floor((2^53 - 1)/4) with the owners of the existing arithmetic fragment; and decide whether the metric extension is adopted under the existing reference_oracle directory or as a sibling package.

Compatibility. Existing PRIME, ISQRT and MOD contracts, cases.json and reference_oracle.py are untouched. The metric extension does not change any digest of the existing fragment.

Next pass (not in this batch). A06.5 model integration (mocked inference interface and deterministic renderer); registry expansion (integer arithmetic, modular arithmetic, primality, integer square root and descriptive statistics) after P03 is accepted; a generalized DAG beyond the fixed metric graph; and caching of registry digests to reduce verification latency.
