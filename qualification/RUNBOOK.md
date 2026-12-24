# Qualification runbook: semantic_compilation, compatibility contract v1.0.0

Status. This runbook qualifies the candidate. Pass 4 did not accept M00 or M01. Pass 5 (§8) adds offline evidence for the canonicalization specification, the independent verification suite, the P02 remediation staging and the cross-implementation corpus. It does not accept M00 or M01. Both remain open until the maintainer supplies the items in §4, runs the networked phases in §2 and records the acceptance decisions in §5. Differential validation stays closed until both acceptance records exist. Items named in §8 as BLOCKED were not supplied in this pass.

## 1. Prerequisites

| Item | Requirement | Verified in this environment |
|---|---|---|
| Node.js | 22.13.0 or later | 22.24.0 (offline phases only) |
| npm | with access to the npm registry for the locked install | not verified (no network) |
| Python | 3.12 (tested); earlier versions not verified | 3.12.3 |
| sha256sum | GNU coreutils | present |
| P02 source | a read-only copy of the P02 repository at revision 437016c3… | supplied by the maintainer; the runs record its path |
| Retrieved upstream tree | laid out as `<12-char revision>/<path>` (see §4) | not supplied |

## 2. Locked Linux build and test commands

Run these on a networked Linux host (x86_64 or arm64), from a clean checkout of the destination repository.

```
cd <destination-repository-root>
node -v && npm -v && python3 -V
npm ci
npm run build
npm test
node contracts/verify-contract.mjs --root . --p02 <P02-root>
node qualification/freeze/verify-freeze.mjs --root . --dist dist
python3 -B compat-fixtures/runners/run_all.py --p01-dist dist --p01-schemas schemas --p02-src <P02-root>/src
python3 -B -W error -m unittest discover -s tests/oracle -p 'test_*.py'
python3 -B differential/harness.py self-test
python3 -B differential/harness.py run
bash qualification/runbook.sh --root . --networked --p02-root <P02-root> --retrieved <retrieved-tree>
```

`npm ci` installs exactly the versions recorded in `package-lock.json` and fails on any integrity mismatch. Do not run `npm install`, because it can rewrite the lock.

Expected results, taken from the offline runs in this pass:

| Command | Expected result |
|---|---|
| `npm ci` | completes; the five locked packages install with the integrity values in `retrieval-manifest.json` (R-18) |
| `npm run build` | exit 0 with no compiler errors |
| `npm test` | 4 of 4 inherited tests pass |
| `verify-contract.mjs --p02` | 43 PASS, 0 FAIL, 1 INFO (P02 does not vendor `query-create-request`) |
| `verify-freeze.mjs` | 61 PASS, 0 FAIL |
| `run_all.py` | reference 89 PASS; P01 89 PASS; P02 75 PASS, 12 DIVERGENT-KNOWN, 2 OBSERVED, 0 FAIL; exit 0 |
| oracle tests | 22 pass; the four oracle files match `qualification/oracle-preservation.sha256` |
| `harness.py self-test` | passed; the kernel is not invoked |
| `harness.py run` | exit 3, reporting GATED, until both acceptance records exist |

The regression module for the P02 remediation is not part of the destination repository and is not applied. Before any P02 change, it fails for exactly the 12 normative vectors:

```
P02_SRC=<P02-root>/src P01_P02_FIXTURES=compat-fixtures python3 -m unittest -v specs/p02-regression/test_p01_p02_conformance.py
```

Recorded before remediation in this pass: 12 failures, all in `test_canonicalization_vectors`, for CANON-NEG-004 to 009, 014 to 017 and 018 to 019.

### Offline phases, runnable without network

```
bash qualification/runbook.sh --root . --p02-root <P02-root>
```

Phases: `prereq contract freeze fixtures oracle differential evidence`. Networked phases are reported BLOCKED unless `--networked` is given. A missing prerequisite is reported BLOCKED, not PASS. The script exits 1 only on FAIL.

## 3. Phase reference

- **prereq.** Checks the Node version (22.13 or later), Python, `sha256sum`, and the checksum file of the fixture package.
- **retrieve.** Verifies the retrieved upstream files against `qualification/retrieval-manifest.json` by git blob. Requires `--retrieved`.
- **lock, build, tests.** Run the networked commands in §2. Require `--networked`.
- **contract.** Runs `contracts/verify-contract.mjs`. With `--p02-root`, it also checks the read-only P02 copy.
- **freeze.** Runs `qualification/freeze/verify-freeze.mjs`, which recomputes the freeze digest with the P01 canonical hash.
- **fixtures.** Runs the compatibility package with the P01 build and the P02 source.
- **oracle.** Checks the preserved independent oracle against its recorded hashes, then runs its tests.
- **differential.** Runs the harness self-test, which does not invoke the kernel, and then the gated `run`, which must report GATED.
- **evidence.** Writes `summary.txt` and the phase outputs to the evidence directory.

## 4. Maintainer retrieval checklist

Lay the retrieved files out as `<retrieved-tree>/<12-char revision>/<path>`. Then run:

```
bash qualification/runbook.sh --phase retrieve --retrieved <retrieved-tree>
```

The verifier reports each file as SATISFIED, MISMATCH or MISSING. A MISMATCH means the retrieved file differs from the expected blob. Record the case, and do not overwrite the expected value without a decision.

| ID | Repository and revision | Path(s) | Closes |
|---|---|---|---|
| R-01 | `pskeffington/atomic_query_compiler` @ `904820890985…` | `schemas/optimization-record.schema.json` | commit-level lineage of the canonical addition |
| R-02 | same | `schemas/query-create-request.schema.json` | commit-level lineage of the canonical addition |
| R-03 to R-11 | same | nine provisional schemas under `schemas/` | confirmation of the provisional batch; promotion is not implied |
| R-12 | same | `package.json`, `package-lock.json`, `src/config/paths.ts` | the originals of the three authorized adaptations |
| R-13 | same | `configs/model-profiles.json` | pins the source reference recorded as `main` |
| R-14 | `pskeffington/atomic_query_compiler` @ `6c2031108cae…` (baseline) | the eleven new schema files | whether the baseline and the pinned revision are one tree |
| R-15 | same as R-01 | 22 ledger entries with no entry-level `source_ref` | records the entry-level source reference |
| R-16 | same as R-01 | none (a statement) | whether any fixture directory exists |
| R-17 | same as R-01 | `api/openapi.json`, `persistence/migrations/sqlite/`, `dist/dashboard/` (conditional) | only if the runtime path constants are kept |
| R-18 | npm registry | `typescript` 6.0.3, `@types/node` 26.6.3, `js-tiktoken` 1.0.21, `base64-js`, `undici-types` | the locked install (integrity values in the manifest) |
| R-19 | same as R-01 | `LICENSE` | licence confirmation; this pass does not finalize the licence |

The expected blob for each file is in `qualification/retrieval-manifest.json`. The self-test confirms that the verifier detects the five pass-3 files that differ from the pinned originals, and accepts the others. It needs the upload directory and the supplied snapshot as arguments: `python3 -B qualification/verify-retrieval.py --self-test --self-test-uploads <uploads-directory> --self-test-source <supplied-snapshot>`.

## 5. Gates and acceptance criteria

**M00 (source recovery, provenance, licence, dependency inventory)** is accepted only when:

- R-01 to R-15 and R-19 are satisfied, or each unsatisfied item is waived in the acceptance record with a stated reason;
- the decisions G-06 (js-tiktoken), G-09 (runtime path constants), and G-10 (environment alias) are recorded;
- the manual sensitive-content review G-13 is recorded;
- the licence is confirmed by the maintainer (R-19).

**M01 (reproducible baseline and inherited regressions)** is accepted only when:

- the locked install, build, and tests (§2) pass on a networked host, with the lock digest and the Node and npm versions recorded;
- the contract, freeze, and fixture commands pass with the expected results in §2;
- the decision G-06 is recorded.

An acceptance record is a file that names the gate, the date, the maintainer, the evidence it relies on, and any waivers. Gates open only when the record exists and `differential/gate-state.json` records `accepted: true`.

The P02 remediation is a separate decision. It is authorized only by the P02 owners, and this runbook does not apply it.

## 6. Evidence to return

- the evidence directory (`summary.txt`, phase outputs, and the completed `retrieve.txt`);
- the output of each networked command in §2, with the lock digest and the Node and npm versions;
- the retrieval results for every R-item;
- the acceptance records for M00 and M01, if made;
- the decisions list (G-06, G-09, G-10, G-12, G-13, and the P02 decisions C-1 to C-4).

## 7. Not executed in pass 4 (pass-5 status in §8)

- The locked install, build, and inherited tests on a networked host (R-18).
- Retrieval of any upstream file.
- The P02 regression module after any remediation (it fails before remediation, as recorded above).
- Differential comparison against the TypeScript kernel (gated).
- Native macOS ARM64 qualification and benchmarks.

## 8. Pass 5 offline commands and recorded outcomes

Working directory for the verification tools: qualification/verification/. Environment variables: P01_JCS is the path to the built P01 canonicalizer (dist/src/canonical/jcs.js); P02_SRC is the P02 source directory; P02_REMEDIATED is 1 only for a remediated P02 tree.

| Command | Recorded outcome | Evidence |
|---|---|---|
| ./node_modules/typescript/bin/tsc -p tsconfig.json (TypeScript 6.0.3, @types/node 26.6.3 and undici-types 8.9.0 from a local cache; npm ci NOT executed) | exit 0 | evidence/p01-baseline-tsc-build.txt |
| node --test "dist/tests/**/*.test.js" on the supplied P01 tree | 3 pass, 1 fail: schemas/query-create-request.schema.json absent (G-39) | evidence/p01-baseline-inherited-tests.txt |
| same, with the uploaded query-create-request schema in a diagnostic copy | 4 pass, 0 fail | evidence/p01-inherited-tests-with-R02-upload.txt |
| python3 -B -W error -m unittest discover -s tests/oracle -p 'test_*.py' -v | 22 tests OK | evidence/oracle-regression-22-tests.txt |
| PYTHONPATH=src python3 -B -m unittest discover -s tests -t . (P02) | 10 import errors: config/simulation.json absent (BLOCKED, G-41) | evidence/p02-suite-discovery-blocked.txt |
| P01_JCS=… P02_SRC=… python3 -B -W error -m unittest test_verification_expansion | 37 tests OK (cross-implementation included) | results/verification_run.txt |
| python3 -B expansion_exhaustive.py 4, 5, 6 | maximum expansion 4.0 at each length (length 6: 2 584 000 tokens, 1 950 202 admitted, 76.7 s) | results/expansion_exhaustive_len{4,5,6}.json |
| P02_SRC=…/s0…s4 python3 -B -m unittest test_c1_c4_remediation | failing 8, 6, 5, 3, 0 of 14 | evidence/p02-regression-stage-*.txt |
| P02_SRC=…/s3 and …/s4 with P02_REMEDIATED=1, cross-implementation corpus | 0 divergences of 951 cases | results/verification_measurements.json |
| patch dry-run of patches/p02/0001 to 0004 in sequence | 4 of 4 apply cleanly and reproduce their stages | pass-5 execution report §6 |

Expected results for the commands above are the recorded outcomes. A change in any outcome is a finding and must be reported, not absorbed into the expectation.
