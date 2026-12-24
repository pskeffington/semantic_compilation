# Dependency-gap report (C01): semantic_compilation

Scope: initial development pass M00 to M01, 2026-12-24. Routine candidate work only. No Git operations, no infrastructure access, no repository writes.

## 1. Baseline identifiers

- START_HERE.md states baseline `6c2031108cae9d622b2cd8caf43dc9a9a08d1e6f`, which is 40 hexadecimal characters.
- PROVENANCE.json states revision `904820890985d83ca12a34a1de7999753b88e6d9031de213a0c5ddb14024e3a5`, which is 64 hexadecimal characters.

The two identifiers have different formats and cannot be reconciled from the supplied material. The provenance chain therefore cannot be tied to a single revision. This is gap G-09.

## 2. Inspection performed

All checks were executed. Outputs are in `qualification/execution-log.md`.

- `/mnt/project` holds 12 governance documents: AGENTS.md, ARCHITECTURE.md, CLAUDE.md, DEVELOPMENT.md, GATES.md, MIGRATION.md, PROVENANCE.json, README.md, RETURN_CONTRACT.md, ROADMAP.md, START_HERE.md and WORK_PACKAGE.md. It contains no source directories.
- `/mnt/user-data/uploads` is empty.
- A filename search of /mnt, /home, /root, /tmp, /srv, /opt, /data and /workspace for lexicon.ts, analyze.ts, pipeline.ts, jcs.ts, validator.ts, *.schema.json, package.json, package-lock.json, LICENSE and tsconfig.json found no project files. The only matches were in /opt/npm-tools, which is container tooling, and in /mnt/skills, which holds unrelated examples.
- Toolchain: Python 3.12.3 with the standard library, Node, npm and tsc present, and sha256sum present. pytest, ruff, mypy, flake8 and pyflakes are absent. Network egress is disabled.

## 3. Missing items

| ID | Item | Evidence | Consequence | Disposition |
|---|---|---|---|---|
| G-01 | Source tree: the 10 TypeScript files named in PROVENANCE.json (lexicon, analyze, segment, decompose, limits, pipeline, state, types, jcs, validator) | Absent from the container | No imports, types, algorithms or tests can be inspected. M00 reconciliation and the M01 baseline cannot start. | BLOCKED on maintainer |
| G-02 | Schemas: atomic-task, common, compiled-query, execution-package | Absent | Offline schema resolution (G02) cannot be checked against the repository | BLOCKED on maintainer |
| G-03 | LICENSE | Absent | License-notice retention (G00) cannot be verified. MIGRATION.md requires review before import. | BLOCKED on maintainer |
| G-04 | Dependency manifests: package.json, a lockfile, tsconfig.json | Not listed in PROVENANCE.json and not present | No locked build is possible. G01 cannot be met. | BLOCKED on maintainer |
| G-05 | Inherited tests and fixtures | PROVENANCE.json lists none and records `"held": []` | The G01 regression baseline is undefined | BLOCKED on maintainer |
| G-06 | Supplemental implementations | MIGRATION.md step 5 presumes them. None were supplied. | Duplicate analysis (M00) is impossible | BLOCKED on maintainer |
| G-07 | Import graph | Depends on G-01 | Missing-module edges are unknown | BLOCKED |
| G-08 | Sensitive-data review | PROVENANCE.json status records heuristic secret screening only. G00 requires manual review. | Cannot be completed for absent files | BLOCKED |
| G-09 | Baseline identifier mismatch | See section 1 | Single-revision provenance cannot be established | ASK MAINTAINER |
| G-10 | Package installation | Network egress is disabled. /opt/npm-tools is unrelated container tooling. | No project dependencies can be fetched, and there is no lockfile to fetch from | ENVIRONMENT: needs a networked build host or a vendored cache |
| G-11 | Static analysis and formatting | pytest, ruff, mypy, flake8 and pyflakes are absent. tsc is present, but no project configuration exists. | Python checks are limited to unittest and mutation runs. TypeScript static analysis is BLOCKED. | PARTIAL |
| G-12 | Native hardware | No macOS ARM64 host | G06 cannot run here | BLOCKED (hardware) |

## 4. Verification required on receipt

The 15 files in PROVENANCE.json (14 source and schema files, plus LICENSE) must be hashed against their recorded blob values before any import. A mismatch means the import is refused and reported. Any file the maintainer supplies that is not listed in PROVENANCE.json must be reported as unexplained, not imported.

## 5. Candidate outputs of this pass

None of these is integrated. Integration waits for M01 acceptance, as CLAUDE.md and WORK_PACKAGE.md require.

| Path | Work package | Content |
|---|---|---|
| docs/formal-semantics.md | C03, C04 | Fragment definitions, theorems with proof sketches, counterexamples, assumptions, evidence map |
| tests/oracle/reference_oracle.py | C04 | Independent standard-library oracle for validation, evaluation, constraints, trust, lowering, canonical serialization and the gate |
| tests/oracle/test_reference_oracle.py | C04 | 22 regression tests, including seeded property tests and coverage assertions |
| tests/oracle/fixtures/cases.json | C04 | 71 fixtures with hand-derived expectations |
| qualification/execution-log.md | Evidence | Exact commands, outputs, mutation results, and items not executed |
| qualification/SHA256SUMS | Evidence | SHA-256 manifest of the files above |

## 6. Work-package status

- **C01**: complete. This report. The governance documents were the only source material available.
- **C02**: not started. It is conditional on C01 finding usable source, which it did not. Blocked by G-01.
- **C03**: candidate. The formal fragment is written and its proofs are argued. Independent review is pending.
- **C04**: candidate. The oracle and fixtures run and pass. No comparison against the compiler has been made, because the compiler source is absent.
- **C05**: partial. The gate contract and abstention rules are specified and exercised on the oracle. Context ingestion and mandatory-context retention are not available in the supplied material.

## 7. Acceptance status

- **M00**: BLOCKED by G-01 to G-09.
- **M01**: BLOCKED by G-01, G-04, G-05 and G-10.
- **G00**: NOT SATISFIED.
- **G01**: NOT SATISFIED.
- **G02**: NOT SATISFIED for the repository. Oracle-level checks of validation and digest rejection were executed, but the repository schemas were not verified.
- **G03**: NOT SATISFIED for the compiler. The oracle's gate was executed.
- **G04**: CANDIDATE EVIDENCE ONLY. The formal document and the oracle exist. No natural-language correctness claim is made. Independent review is pending.
- **G05, G06, G07**: NOT STARTED.

The last accepted checkpoint remains the supplied governance material. No promotion has occurred.

## 8. Next executable pass

The pass requires the maintainer to supply, as separate sanitized archives:

1. The root src/ tree, the schemas/ tree and LICENSE.
2. The baseline identifier, reconciled to a single revision.
3. A networked build host, or a vendored dependency cache with a lockfile.

Once these are received, the next pass will:

1. Verify each file against PROVENANCE.json, screen for sensitive content, and inventory imports and tests (M00).
2. Attempt a locked build and the inherited test run on Linux. Record failures without weakening any test (M01).
3. Run differential tests. Feed the same structured specifications to the TypeScript validator and evaluator and to tests/oracle. Any disagreement is reported as a defect in the compiler or in the oracle, with the failing input attached. The oracle is not edited to match the compiler.
4. Reconcile the baseline identifiers, and update the provenance ledger for each imported file.
