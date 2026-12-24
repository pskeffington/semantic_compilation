# A06 batch 1: method, assumptions, invariants and claims

Scope: confusion-matrix metrics only (A06.1 typed compilation, A06.2 exact execution, A06.3 independent verification, A06.4 dependency-aware release for the metric graph). A06.5 (language-model integration) and registry expansion (integer, modular, primality, integer square root, descriptive statistics) are not in this batch.

## 1. Definitions

Cells TP, FN, TN, FP are natural numbers with 0 <= x <= L, where L = floor((2^53 - 1) / 4) = 2251799813685247. The bound keeps every derived integer inside the I-JSON safe range, since TOTAL = TP + FN + TN + FP <= 4L <= 2^53 - 1.

Marginal operands:
- ActualPositive AP = TP + FN
- ActualNegative AN = TN + FP
- PredictedPositive PP = TP + FP
- PredictedNegative PN = TN + FN
- Correct C = TP + TN
- Total T = TP + FN + TN + FP

Metrics (numerator / denominator):
- Sensitivity = TP / AP
- Specificity = TN / AN
- PPV = TP / PP
- NPV = TN / PN
- Accuracy = C / T

A metric is defined exactly when its denominator is nonzero. A zero denominator is represented as UNDEFINED with the zero operand named, never as 0 or as a limit.

## 2. Typed contract (P01)

Operands are typed. Cell types are TRUE_POSITIVE, FALSE_NEGATIVE, TRUE_NEGATIVE and FALSE_POSITIVE. Marginal types are ACTUAL_POSITIVE, ACTUAL_NEGATIVE, PREDICTED_POSITIVE, PREDICTED_NEGATIVE, CORRECT and TOTAL. Ratios have type RATIONAL. Each metric's numerator and denominator types are fixed by the registry. A declared operand that differs from the template is rejected (NUMERATOR_SUBSTITUTION or DENOMINATOR_SUBSTITUTION).

Binding rules: the matrix must be complete (all four cells, no inference of a missing cell); cells are plain integers, never lists, booleans, floats or strings; declared marginals must equal the derived values (CONTRADICTORY_BINDING otherwise); metric identifiers are closed and unique; unknown members fail closed.

## 3. Exact execution (P02)

Canonical rational: a reduced fraction with positive denominator, and 0 is 0/1. Decimal text is produced only under an explicit policy (rounding r in {HALF_EVEN, HALF_UP, TRUNCATE}, places p, unit u with scale s(FRACTION)=1, s(PERCENT)=100). For v = n/d the decimal integer is m = round_r(n * s * 10^p / d) and the text is m / 10^p written with p digits. The executor performs this with divmod on integers only.

## 4. Independent verification (P03)

P03 shares no code path with P02. It recomputes every expected value from the source cells using gcd only, regenerates the expected specification from the source record and compares it canonically, and checks each decimal with an interval test that does not compute a rounding.

Decimal validity theorem. Let x = n/d, let N = n * s * 10^p, and let m be the claimed integer, so E = N - m*d and x - m = E/d. Then m is a valid r-rounding of x if and only if:
- TRUNCATE: 0 <= E < d.
- HALF_UP: 2|E| < d, or 2E = -d.
- HALF_EVEN: 2|E| < d, or (2|E| = d and m is even).

Proof sketch. Let k = floor(x). TRUNCATE selects m = k, which is equivalent to 0 <= x - m < 1. For the other two policies, any m with |x - m| < 1/2 is the unique nearest integer, and a tie x = k + 1/2 is resolved by policy: HALF_UP chooses k + 1, which gives x - m = -1/2, i.e. 2E = -d; HALF_EVEN chooses whichever of k and k + 1 is even, which gives 2|E| = d together with m even. Since the tie candidates differ in parity, exactly one choice is valid, so the test is unambiguous. E = 0 means the decimal is the exact value and is classified VERIFIED_EXACT; any other valid m is VERIFIED_APPROXIMATION. QED.

## 5. Release (A06.4)

Nodes are evaluated in topological order. Each node is VERIFIED_EXACT or VERIFIED_UNDEFINED when it matches the independent value and all its dependencies are verified; FAILED when it does not match; or BLOCKED_UPSTREAM when a dependency failed. The release decision is AUTHORIZED only when every node passes, there are no failures, and the constant-output collapse check passes. Each node carries a binding digest over the contract, the source digest, the specification node and the reported entry. A record is current only if recomputation reproduces every binding digest. A digest never establishes correctness by itself.

## 6. Assumptions

- A1. Cell values are the authoritative bound operands. The source record digest binds integrity, not provenance.
- A2. The textbook definitions above are the intended meaning of the metric names.
- A3. Zero denominators are undefined, not zero.
- A4. Decimal output requires an explicit policy. No default rounding is assumed.
- A5. All JSON integers lie in the I-JSON safe range, and derived integers stay within it because of the bound L.
- A6. The registry file is the shared versioned contract. P02 and P03 bind to its canonical digest.

## 7. Invariants

- I1. Numerator <= denominator for every metric, because numerator events are a subset of denominator events.
- I2. Canonical rationals are reduced with positive denominators, so the representation is unique.
- I3. AP + AN = PP + PN = T.
- I4. Scaling: for every integer k >= 1, each metric of k*c equals the metric of c whenever the denominators are nonzero. Both sides scale linearly.
- I5. Label exchange: the map TP <-> TN, FN <-> FP sends Sensitivity to Specificity and PPV to NPV, and leaves Accuracy unchanged. The regression fixture label-swapped-B checks this exactly.
- I6. A metric is undefined if and only if its denominator is zero.

## 8. Complexity

P01 is O(|metrics| + |cells|). P02 evaluates at most 32 nodes with integers of at most 256 bits, so each node costs O(1) word-scale operations; under the registry bounds every sum stays below 2^53, and the largest decimal scaling step (12 places, PERCENT) stays below 2^100, well inside the 256-bit limit. P03 performs the same number of integer operations plus one canonical digest per node, so its cost is O(|V| * s), where s is the size of the canonical document. Measured sandbox medians are in evidence/measurements.json; they are environment-specific.

## 9. Observations and non-claims

Computational observation (not a proof about any model's internals). The maintainer's Benchmark A failures are exactly reproduced by two denominator substitutions: PPV reported as TP/AP = 90/100 = 90%, and NPV reported as TN/AN = 180/200 = 90%. Benchmark B's uniform 83.33% matches no ratio formed from the available cells and marginals (checked exhaustively over every ratio whose numerator is one cell or sum and whose denominator is one sum), so it is consistent with constant-output collapse rather than with any single substitution. The claim verifier's collapse check flags both benchmarks. The substitution explanation is exercised by the P01 declaration tests and by the P03 specification classifier, which reject exactly these substitutions.

Claims made: exact and approximate verification of the metric definitions above for the tested domain; detection of the listed tamper classes; deterministic output across processes and hash seeds.

Claims not made: correctness of natural-language interpretation; behaviour outside the tested domain; native macOS ARM64 behaviour; authenticity or provenance of source values; any result from the maintainer's native runs, which were not reproduced here.

## 10. Gate mapping (A06 gates)

- A06-G01 (both benchmarks 5/5 exact): PASS in the sandbox. Tests: ExactExecutionTests.test_both_biomedical_benchmarks..., release AUTHORIZED in IndependentVerificationTests.
- A06-G02 (formulas rendered correctly): PASS. Renderings are compared with the registry templates in ExactExecutionTests.test_formula_renderings... and in the tamper battery.
- A06-G03 (operand and denominator substitutions rejected): PASS. P01 declaration tests, P02 type checks, and P03 specification classification.
- A06-G04 (verifier detects corrupted results): PASS. 17 tamper classes, all detected.
- A06-G05 (failed dependencies block release): PASS. test_failed_upstream_dependency_blocks_only_its_dependents.
- A06-G06 (undefined quantities explicit): PASS. Zero-event fixtures and verified undefinedness.
- A06-G07 (existing regression suites remain passing): PASS for the existing oracle suite (22/22, unmodified). The inherited TypeScript suites are BLOCKED here and were not run.
- A06-G08 (reproducible and bounded): PASS. Byte-identical output across three hash seeds, and operation-count, input-bound and bit-length limits tested.
- A06-G09 (P01, P02, P03 independence): PASS. AST import scan and codec identity test.
