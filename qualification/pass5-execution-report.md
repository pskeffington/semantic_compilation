# Pass 5 execution report: semantic_compilation (P01)

Status. Pass 5 executed the work that the supplied material allows. Implemented and executed: the mathematical revision of the canonicalization domain, an independent reference and verification suite, candidate remediation patches for C-1 to C-4 verified against the normative boundary tables, a cross-implementation corpus, the dependency-gap consolidation, and the byte-entry audit. Not executed, because the inputs were not supplied: the 89-vector compatibility package, the P02 integration suite, the networked locked install, native qualification, and the differential harness. M00 and M01 are not accepted. Differential validation remains gated.

## 1. Baseline, inputs and environment

Governing documents: the /mnt/project governance set (AGENTS.md, CLAUDE.md, START_HERE.md, WORK_PACKAGE.md, GATES.md, RETURN_CONTRACT.md, ROADMAP.md, ARCHITECTURE.md, DEVELOPMENT.md, MIGRATION.md, RUNBOOK.md) and the pass-4 qualification documents.

Input hashes (qualification/evidence/input-hashes.txt):

| Input | SHA-256 |
|---|---|
| semantic_compilation.zip (migrated repository) | ab5f414f77cb29045443f0e75aa9d8de4f257b6ab0d6c4bebe6483fc8e3ff01c |
| semantic_compilation-main.zip (recovered P01 tree) | 4a974c10ccc68419ce21eb482baed136e106ef4d56a2c7b3b586bdc8078c0ba6 |
| joint_adaptive_execution-main.zip (P02 source) | e12b0c73f87f5dec6f7fde9e54d0c5baa5c39378f4784665b775ad5700d1e3fe |
| Archive.zip (AQC repository snapshot; schema cross-check only) | 13dda9c005f269b231c131645177779afce770a86df5a03959447e6b66d3c1ad |
| query-create-request_schema.json (user upload) | 5462761010e87e863d91ebafef0a56ae5410fdc62994d1f346490c0fe67fc1a7 |

Baseline identifiers. START_HERE.md states 6c2031108cae9d622b2cd8caf43dc9a9a08d1e6f (40 hexadecimal characters). PROVENANCE.json states 904820890985d83ca12a34a1de7999753b88e6d9031de213a0c5ddb14024e3a5 (64 hexadecimal characters). The two are unreconciled (G-14).

Provenance of the recovered P01 tree. Checked against PROVENANCE.json using SHA-256 git blob IDs: 34 of 39 entries match verbatim. The 5 others are explained: 2 restored files (src/objects/types.ts, schemas/execution-package.schema.json) and 3 authorized adaptations (package.json, package-lock.json, src/config/paths.ts). No entry is unexplained.

Migrated repository compared with the recovered tree. 33 files identical. 2 differ: PROVENANCE.json and ROADMAP.md, both root governance documents. 7 exist only in the migrated repository: SHA256SUMS, cases.json, reference_oracle.py, test_reference_oracle.py, formal-semantics.md, execution-log.md, dependency-gap-report.md.

Environment. Linux, Node v22.24.0 (engines requires 22.13.0 or later), Python 3.12.3, TypeScript 6.0.3 (global). @types/node 26.6.3 and undici-types 8.9.0 were taken from /opt/npm-tools. Their versions match the lockfile; their integrity was not checked against the registry tarballs, which requires network access. js-tiktoken and base64-js are not present locally and are not imported by the build. Network egress is disabled. npm ci was not executed.

## 2. Section 1: mathematical remediation

Deliverable: specs/canonicalization-domain.md (revised).

Corrections made:
- Domain quantifiers. P1 to P5 quantify over V_C (values whose numbers lie within MAX), the domain on which C is defined. P6 quantifies over packages whose content lies in V_C. Closure statements quantify over D. Contract text v1.0.0 quantified over V, on which C is undefined.
- ι is partial. Duplicate names and unpaired surrogate escapes have no image in V.
- P5 has no hypothesis. The hypothesis "C(v) in D" of v1.0.0 is removed; admission of the canonical text is the closure question.
- CE-1 corrected. Rejection of 9007199254740992 and 9007199254740993 is required by exact integer identity under RFC 7493, not by P3. Under binary64 the two literals denote the same value, so value-level P3 is not violated.
- Lemma 6.2 proof restated with explicit case analysis for m = 1, powers of ten, and non-powers of ten.
- Output bound. The v1.0.0 bound of 25n is replaced by Theorem 6.6, |C| ≤ 4n, which is verified and is not a proof of optimal constant.
- Closure. Lemma 6.5 shows that only L1 can fail under canonicalization. Corollary 6.7 gives the sufficient condition 262 144 octets. CE-11 gives a counterexample at the octet limit.
- Integrity. §7.2 separates content integrity (V) from authenticity and authorization. CE-12 records that a recomputed digest passes V for forged content.

Verified claims, with artifacts:

| Claim | Evidence | Result |
|---|---|---|
| Reference shortest-digit selection agrees with Python's shortest repr | test_shortest_digits_agree_with_python_repr_on_random_binary64; test_subnormals_agree_with_python_repr | 0 mismatches of 4 000 random and 500 subnormal binary64 magnitudes (A3, sample-based) |
| Midpoint ties round to the even neighbour | test_ties_round_to_even_neighbour | 300 cases; agrees with Python float() on each literal (A2) |
| Expansion bound for numbers of at most 6 characters | expansion_exhaustive.py 4, 5, 6 | maximum 4.0 at each length; 2 584 000 tokens at length 6, of which 1 950 202 are admitted |
| Expansion bound for numbers of at least 7 characters | Lemma 6.4 and test_expansion_bound_for_longer_tokens | analytic ≤ 25/7 ≈ 3.571; sample of 3 000 tokens, worst 2.286 |
| Closure counterexample CE-11 | test closure_counterexample_at_octet_limit; cross-implementation closure test | admitted 1 048 576-octet input; canonical output 3 565 156 octets on the reference, P01 and P02 |
| Sufficiency below 262 144 octets | test_closure_holds_below_quarter_octet_limit | 12 documents; worst output 554 671 octets (ratio 2.116) |
| CE-1 value identity | CE1Correction (2 tests) | both literals rejected; both map to binary64 2^53 |
| Properties P2, P3, P4, P5 on random corpora | DeterminismAndProperties; EncodingAdmissionAndGrammar | pass |
| Integrity invariance and binding (§7.1) | IntegrityAndAuthenticity | pass |

Unresolved mathematical obligations: independent review of the proofs of Lemma 6.2 and Theorem 6.6, including the reliance of Theorem 6.6 on a finite enumeration; assumptions A1 (SHA-256 collision resistance, computational), A2 (correctly rounded conversion), and A3 (shortest representation, sample-based); decisions D-1 to D-4.

## 3. Section 2: cross-project compatibility remediation

Deliverables: patches/p02/0001 to 0004 (cumulative, against an unmodified copy of the supplied P02 source), specs/p02-regression/test_c1_c4_remediation.py, contracts/aqc-p01-p02-v1.1.0-proposal.md.

| Patch | Divergence | Change | Size |
|---|---|---|---|
| 0001-C1-float-safe-range | C-1 | parse_float hook rejects non-finite and |x| > 2^53−1; _check and canonicalize reject out-of-range floats | +13 −2 |
| 0002-C2-forbidden-member-names | C-2 | _unique_pairs rejects __proto__, constructor and prototype as member names at any depth, after the duplicate check | +3 |
| 0003-C3-size-and-value-limits | C-3 | parse_strict rejects inputs above 1 048 576 octets before parsing and more than 250 000 values after parsing; depth limit unchanged | +21 |
| 0004-C4-structural-invariants-candidate | C-4 | aqc.check_package rejects duplicate task identifiers and dependency cycles (candidate; NOT recommended for application without D-2) | +32 |

Regression results, specs/p02-regression/test_c1_c4_remediation.py, 14 tests, recorded per stage:

| Stage | Patches applied | Failing tests |
|---|---|---|
| s0 | none (supplied source) | 8 of 14 |
| s1 | 0001 | 6 of 14 |
| s2 | 0001 to 0002 | 5 of 14 |
| s3 | 0001 to 0003 | 3 of 14 (C-4 tests: function absent) |
| s4 | 0001 to 0004 | 0 of 14 |

Cross-implementation corpus (951 cases, qualification/verification/results/verification_measurements.json):
- Recovered P01 against the reference: 0 divergences.
- P02 before remediation: 283 divergences, in category C-1 (277), C-2 (4) and C-3 (2). Each category occurs, and no other category occurs.
- P02 after patches 0001 to 0003 (s3), and after 0004 (s4): 0 divergences.

Canonical output for admitted inputs. The regression test CanonicalEncodingUnchangedForAdmittedInputs and the cross-implementation corpus show identical canonical bytes before and after the patches for every admitted input.

Investigation of canonical output expansion and producer-consumer admission. Findings:
- P01 limits.ts POLICY sets outputBytes to 8 388 608 octets. P02, under C-3, refuses any input above 1 048 576 octets. A package between those sizes is therefore emitted by the producer and refused by the consumer. This is a producer-consumer admission inconsistency (G-40, D-1).
- P02's canonicalize has no output limit, so a canonical text above 1 MiB can be produced but not re-admitted by P02 under C-3 (CE-11).
- The digest calculation in P02 is unaffected, because canonicalize is applied to in-memory values.

Acceptance criterion A3 of the remediation specification (the existing P02 test suite passes unchanged) is not evidenced. The suite is BLOCKED (G-41), so this criterion is recorded as not verified.

## 4. Section 3: verification expansion

Deliverables: qualification/verification/test_verification_expansion.py (37 tests, all pass), reference_canonicalizer.py, expansion_exhaustive.py, runners for P01 and P02, results/.

Coverage of the eight categories requested:

| Category | Tests and artifacts | Result |
|---|---|---|
| Binary64 rounding boundaries and subnormals | Binary64RoundingAndSubnormals (4) | pass |
| Canonical output expansion | CanonicalExpansionAndClosure (3); expansion_exhaustive.py | pass |
| Unicode and UTF-16 ordering | OrderingUnicode (2); unicode-object corpus, cross-implementation | pass |
| Duplicate identifiers and dependency cycles | StructuralInvariantsR5 (3); P02 candidate tests (3) | reference and candidate pass; the P01 structural module (validate.ts) was not executed in pass 5 |
| Malformed UTF-8 and byte order marks | EncodingAdmissionAndGrammar (8); malformed corpus, cross-implementation | pass |
| Resource exhaustion boundaries | octet, value-count and depth boundaries in EncodingAdmissionAndGrammar; size, count, depth in corpus | pass |
| Digest integrity versus authenticated provenance | IntegrityAndAuthenticity (4) | pass; forgery demonstrated, as intended |
| Deterministic serialization across implementations | CrossImplementation (3), 951 cases | pass |

Preservation requirements: the 22 oracle regression tests pass, unmodified (qualification/evidence/oracle-regression-22-tests.txt). The 89 compatibility vectors cannot be preserved or run, because they are not supplied (G-44).

## 5. Section 4: qualification and dependency reconciliation

Deliverables: qualification/dependency-gap-register.md (G-01 to G-48), qualification/RUNBOOK.md (section 8 added).

Register. All 37 entries were reviewed. 15 were updated with pass-5 evidence (G-04, G-06, G-07, G-09, G-10, G-16, G-23, G-27, G-28, G-29, G-30, G-31, G-32, G-33, G-36). 11 were added (G-38 to G-48). Proposed resolutions are recorded for D-1 to D-4, G-06, G-09 and G-10, with the evidence for each. The consolidated maintainer requirements are listed at the end of the register.

Findings from the review of G-06, G-09 and G-10:
- G-06: js-tiktoken is never imported in src, tests or configs.
- G-09: OPENAPI_PATH, MIGRATIONS_DIR and DASHBOARD_DIR are defined in src/config/paths.ts and are not consumed in the P01 tree.
- G-10: AQC_UNAVAILABLE_CAPABILITIES is read directly by src/compiler/codegen/model-profiles.ts, with no alias. This is a live consumer, so an alias decision is required.

P01 byte-reading entry points (audit, G-31):

| Site | Operation | Strict UTF-8 | BOM handling | Finding |
|---|---|---|---|---|
| src/schema/validator.ts:203 | readFileSync(…, "utf8") then JSON.parse | no | rejected incidentally by JSON.parse | invalid bytes silently replaced with U+FFFD and accepted |
| src/compiler/codegen/model-profiles.ts:22 | readFileSync(…, "utf8") then JSON.parse | no | as above | as above |
| src/config/paths.ts:9 | readFileSync(…, "utf8") then JSON.parse (manifest) | no | as above | as above |
| src/canonical/jcs.ts parseStrictJson | takes a string; no byte decoding | depends on callers | not handled | guarantee depends on callers (G-31) |

Fix validated in Node v22.24.0, not applied: new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}). The BOM is kept and then rejected by JSON.parse with SyntaxError. Invalid UTF-8 is rejected with TypeError.

P02 byte-reading entry points: parse_strict decodes bytes with strict UTF-8 and rejects a leading BOM through json.loads. aqc.contracts reads with read_text(encoding="utf-8"), which is strict. Both satisfy A4.

Inconsistencies found and recorded:
- The register (G-04) states that the inherited P01 test passes 4 of 4. On the migrated archive it passes 3 of 4, because the schema is absent. It passes 4 of 4 with the uploaded schema. Recorded in G-04 and G-39.
- The runbook (§2) expected 4 of 4 for the inherited tests. Same resolution.
- The register describes a frozen set of schemas. The migrated repository contains 4 schema files (atomic-task, common, compiled-query, execution-package). Recorded in G-38.
- The register and runbook refer to scripts and fixtures that are not supplied (qualification/runbook.sh, differential/harness.py, contracts/verify-contract.mjs, compat-fixtures/). Recorded in G-44 and G-45.
- The execution log and dependency-gap report refer to qualification/ and tests/oracle/ paths, while the migrated zip places the files at the root. Recorded in G-46.
- P01 pipeline limits (524 288 octets, 200 000 values) disagree with the contract admission bounds (1 048 576 octets, 250 000 values). Recorded in G-40.

Gate status. M00 and M01 are not accepted. Differential validation is gated and was not run.

## 6. Patch application and stage verification

Each patch was checked by applying it to the previous stage in a scratch copy, then confirming that the result is byte-identical to the recorded stage. All four apply cleanly and reproduce their stage. The supplied P02 src tree is byte-identical to the archive (0 differing files). No file under the supplied P02 tree was modified.

## 7. Deliverables and manifest

| Path (under pass5/) | Content |
|---|---|
| specs/canonicalization-domain.md | revised mathematical specification |
| specs/p02-regression/test_c1_c4_remediation.py | normative boundary regression module, 14 tests |
| contracts/aqc-p01-p02-v1.1.0-proposal.md | proposed compatibility contract revision (proposal only) |
| patches/p02/0001 to 0004 .patch | isolated P02 remediation patches |
| qualification/dependency-gap-register.md | updated register, G-01 to G-48 |
| qualification/RUNBOOK.md | updated runbook, section 8 added |
| qualification/pass5-execution-report.md | this report |
| qualification/verification/ | reference canonicalizer, exhaustive enumerator, 37-test suite, P01 and P02 runners, results |
| qualification/evidence/ | logs: P01 build and tests, oracle, P02 regression per stage, P02 suite discovery, input hashes |
| qualification/SHA256SUMS | SHA-256 manifest of every file above |

Pass 5 does not produce a complete runnable checkpoint archive, because M00 and M01 are not accepted.

## 8. Failed cases, defects and test-code corrections

Failures recorded as findings (not corrected, since they are the subject of the work):
- Baseline P01 inherited test: 3 of 4 on the migrated archive (missing schema; G-39).
- Baseline P02 regression: 8 of 14 fail before remediation, as expected.
- Baseline P02 cross-implementation: 283 divergences in categories C-1, C-2 and C-3, as expected.
- P01 byte-reading sites that use non-strict decoding (G-31).
- P01 pipeline limits that disagree with the contract (G-40).
- Closure counterexample CE-11 (G-42).
- P02 integration suite: all 10 modules fail to import (G-41).

Test-code defects corrected during the pass. Seven test expectations were wrong, and each was corrected. No implementation expectation was relaxed:
1. Round-trip test passed out-of-domain values (above 2^53) to admission. The test now restricts to the admitted domain.
2. Idempotence test had the same defect, and was restricted in the same way.
3. Midpoint tie test included midpoints above MAX/2. Restricted to the admitted range.
4. CE-1 test called the canonical encoder on a value outside its domain. It now uses the §5.2 number formatter, which is the definition of the digits.
5. Negative-zero invariance test compared packages whose ratio values differed (0.5 and −0.0). The base ratio is now 0.0.
6. Midpoint tie test sample: the candidate pool was enlarged from 600 to 2 000 so that the unchanged threshold of 250 checked cases is met (300 checked). The threshold was not lowered.
7. P02 regression expected canonical order "{"prototypes":1,"proto":1}", which is wrong: "proto" is a prefix of "prototypes" and sorts first. Corrected to "{"proto":1,"prototypes":1}"; this also cleared test_resembling_names_accepted at stages s2 to s4.

## 9. Unresolved dependencies and maintainer requirements

See qualification/dependency-gap-register.md, section "Consolidated maintainer requirements". In summary: decisions D-1 to D-4 and G-06, G-09, G-10; authorization of P02 patches 0001 to 0003 (and 0004 if D-2 is adopted); supply of config/ for the P02 suite; supply of the 89-vector package and the runbook scripts; supply of the complete P01 source or confirmation of the migrated subset as the destination; the retrieval manifest for the blob check of query-create-request.schema.json; the networked locked build; hardware for native qualification.

## 10. Limits of the evidence and next executable pass

Evidence is sample-based where stated (A3, the cross-implementation corpus, the random-token expansion sample). The exhaustive expansion result is a computational verification of a finite statement, reproducible with expansion_exhaustive.py. Timings are single runs and are not benchmarks. No claim is made about native macOS ARM64 behaviour, production readiness, semantic correctness of any compilation, or the behaviour of the 89-vector package, which was not run.

Next executable pass, once the maintainer has supplied the items in section 9 and authorized the P02 patches: apply patches 0001 to 0003 in the P02 repository, run the P02 suite unmodified, run the regression module and the cross-implementation corpus against the authorized tree, run the 89-vector package if supplied, run the networked locked build, and then record M01 acceptance or its failure.
