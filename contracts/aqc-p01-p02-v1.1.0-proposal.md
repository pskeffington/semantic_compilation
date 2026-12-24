# Proposed compatibility contract revision: aqc-p01-p02 v1.1.0 (proposal)

Status: proposal for owner decision. It is not a frozen contract, and it does not modify v1.0.0. Contract v1.0.0 remains normative until the P01 and P02 owners adopt this revision. Adoption of the MAJOR items requires a migration plan and coordinated release, as stated in §5.

## 1. Purpose

This proposal settles the open decisions that the pass-5 evidence bears on: D-1 (canonical output bound), D-2 (consumer-side structural invariants, observation C-4), D-3 and D-4. It states what the normative set becomes if each decision is adopted. Each item below cites the evidence in the pass-5 execution report.

## 2. Proposed changes

### 2.1 R5 becomes consumer-enforced (D-2) — MAJOR

Under v1.1.0 a consumer rejects a package whose task identifiers are not pairwise distinct, or whose dependency relation contains a cycle. Rejection is by the structural check, reported with error class ERR_STRUCTURAL.

Evidence. Observation C-4: P02's check_package accepts a package with duplicate identifiers (PKG-N-013) and a dependency cycle (PKG-N-014), and import_task binds a duplicate identifier to its first occurrence without error. P01 rejects both at its structural step. Candidate implementation: patches/p02/0004-C4-structural-invariants-candidate.patch, which adds _structural_violation and calls it from check_package. Regression: specs/p02-regression/test_c1_c4_remediation.py, class StructuralInvariantsC4 (3 tests, passing at stage s4).

Dangling dependency edges are not part of R5 under this proposal. They are caught by the import binding rule R6, which requires dependency outputs to be keyed by exactly the dependencies. A separate decision is needed before adding a dangling-edge rule.

Compatibility effect. Packages that v1.0.0 accepts and that contain duplicate identifiers or cycles are rejected under v1.1.0. No canonical digest changes for accepted packages.

### 2.2 Producer bound on canonical output (D-1) — MAJOR for producers

Under v1.1.0 a producer emits a package only if its canonical encoding has at most 1 048 576 octets. The consumer's input bound of 1 048 576 octets (C-3) then applies to every package it receives.

Evidence. Theorem 6.6 bounds the canonical output by four times the input. Counterexample CE-11 shows an admitted 1 MiB input whose canonical output is 3 565 156 octets, verified on P01 and P02. P01's limits.ts sets outputBytes to 8 388 608 octets, so P01 can emit a package between 1 MiB and 8 MiB that a C-3 consumer refuses. This is a producer-consumer admission inconsistency, and it is the concrete form of the question on canonical output expansion posed in the pass-5 request.

Options. (A) Producers bound their canonical output to 1 048 576 octets (recommended). (B) The consumer bound is raised to 8 388 608 octets to match P01's current policy. Option B is MAJOR for the consumer, enlarges the admitted set, and enlarges the memory used by parse_strict. Option A is recommended.

### 2.3 Limits of the compilation pipeline and of admission

Under v1.1.0 the P01 compilation pipeline policy must be no stricter or looser than the admission domain for the inputs it accepts. The pipeline policy currently sets inputBytes to 524 288 octets and values to 200 000, against the contract bounds of 1 048 576 octets and 250 000 values.

Evidence: src/compiler/limits.ts (POLICY). The stricter pipeline limits reject some documents that the contract admits. This is a conformance gap in P01 and does not create a producer-consumer inconsistency. Recommendation: align the pipeline limits to the contract in a MINOR revision, after M01 acceptance.

### 2.4 Error classes remain advisory (D-4) — MINOR

Error classes are advisory and are not compared by the compatibility runner. The contract states that the accept or reject outcome is normative and that the canonical digest and length are compared for accepted inputs. P01 labels a byte order mark as ERR_PARSE, whereas L0 names ERR_ENCODING. Align the label in documentation.

### 2.5 Forbidden member names remain a policy (D-3) — MINOR

L7 remains a policy exclusion. Both P01 and P02 enforce it identically: P02 after candidate patch 0002, P01 as shown by its 89 of 89 vectors in the earlier pass. The contract text records that the rule is cross-language hygiene and not a mathematical necessity (CE-4).

### 2.6 Integrity clarification (§7.2 of the specification) — MINOR

V(P) is content integrity. The contract states that it is not authenticity or authorization. A future revision may add a signature member under a separate specification. This proposal does not add one.

## 3. Changes not proposed

- No change to L0 to L8 predicates, or to the canonical encoding of any admitted value. The regression evidence confirms that canonical digests for admitted inputs are unchanged by patches 0001 to 0003 (test CanonicalEncodingUnchangedForAdmittedInputs and the cross-implementation corpus).
- No change to the digest rule H.
- No change to the wire identifiers pending a coordinated migration (DEVELOPMENT.md).

## 4. Versioning

- MAJOR: §2.1 (accepted-set change for packages with structural violations) and §2.2 under option B.
- MINOR: §2.3, §2.4, §2.5 and §2.6.
- Each change carries new fixtures. The R5 cases become negative fixtures under PKG-N-013 and PKG-N-014. The output bound becomes a negative fixture on the CE-11 input, with the expected rejection by the producer, and a positive fixture at 262 144 octets.

## 5. Migration

1. Owners review this proposal and decide D-1 to D-4. Record each decision in the dependency register.
2. P01 implements the producer bound (option A) and the pipeline alignment (§2.3), with the CE-11 negative fixture. Requires M01 acceptance for integration.
3. P02 applies patches 0001 to 0003 under owner authorization, then patch 0004 if D-2 is adopted, then the MAJOR version of the contract.
4. Both implementations run the regression module specs/p02-regression/test_c1_c4_remediation.py and the cross-implementation corpus in qualification/verification/. Both must report zero divergences for in-domain and out-of-domain cases, except the v1.1.0 rejections explicitly listed.
5. The P02 integration suite is run in its own environment, once config/simulation.json is supplied (G-42).

## 6. Acceptance criteria for v1.1.0

- The regression module passes in full against the remediated P02.
- The cross-implementation corpus reports zero divergences for P01 and for remediated P02.
- The canonical digests of every admitted fixture are unchanged, as recorded in the 89-vector manifest once that manifest is supplied (G-27).
- The P02 integration suite passes without modification, in its own environment (G-42).
- The owners record D-1 to D-4 decisions with the evidence cited here.
