# Execution log: semantic_compilation, initial pass M00 to M01 (candidate scope)

Baseline (START_HERE.md): `6c2031108cae9d622b2cd8caf43dc9a9a08d1e6f`
Revision (PROVENANCE.json): `904820890985d83ca12a34a1de7999753b88e6d9031de213a0c5ddb14024e3a5`
The two identifiers differ in format and are unreconciled (gap G-09).

Environment: Linux container, user `root`, Python 3.12.3, Node v22.24.0, tsc 6.0.3 (present, not run, no project configuration), network egress disabled, no Git operations, no repository writes.

Work tree: `/home/claude/semantic_compilation`, with repository-relative paths.

## 1. Commands and recorded outcomes

### 1.1 Inspection

Commands: `ls -la /mnt/project`; `ls -la /mnt/user-data/uploads`; `ls -la /home/claude`; `find /mnt /home /root /tmp /srv /opt /data /workspace -maxdepth 6` filtered by the names lexicon.ts, analyze.ts, pipeline.ts, jcs.ts, validator.ts, *.schema.json, package.json, package-lock.json, LICENSE and tsconfig.json; and a presence check for python3, node, npm, tsc, pytest, ruff, mypy, flake8, pyflakes and sha256sum.

Outcome: `/mnt/project` holds 12 governance documents and no source directories. `/mnt/user-data/uploads` is empty. No project source, schema, licence, manifest or test file was found. Matches were limited to `/opt/npm-tools` (container tooling) and `/mnt/skills` (unrelated examples). Present: python3, node, npm, tsc, sha256sum. Absent: pytest, ruff, mypy, flake8, pyflakes.

### 1.2 Work tree

Command: `mkdir -p "$W/docs" "$W/qualification" "$W/tests/oracle/fixtures"` with `W=/home/claude/semantic_compilation`.

Outcome: created, writable.

### 1.3 Regression suite, first run

Command: `python3 -B -W error -m unittest discover -s tests/oracle -p "test_*.py" -v`

Outcome: `Ran 22 tests in 0.195s`, `OK`, exit 0.

### 1.4 Regression suite, after coverage assertions

Coverage assertions were added to `test_compilation_preserves_value_and_runtime_failure`, `test_satisfiability_matches_product_enumeration` and `test_taints_equal_reachable_untrusted_inputs`, so that each test fails if only one branch is exercised. The same command was rerun.

Outcome: `Ran 22 tests in 0.192s`, `OK`, exit 0.

### 1.5 Final consolidated run

Commands, in sequence: environment capture (`whoami`, `python3 --version`, `node --version`, `tsc --version`); fixture statistics computed with `json.load`; the regression suite with `-v`; a search for `__pycache__` and `*.pyc`; and `wc -l` on the artifacts.

Outcome:

- Environment: root; Python 3.12.3; Node v22.24.0; tsc 6.0.3.
- Fixtures: `cases=71`. By kind: scalar 14, dag 15, constraints 14, gate 17, canonical 7, json_text 4. By expected status: accepted 24, rejected 41, abstained 6.
- Suite: 22 tests, all `ok`, `Ran 22 tests in 0.194s`, `OK`, exit 0. Test names are listed in the transcript and are the 22 methods defined in `tests/oracle/test_reference_oracle.py`.
- Bytecode: no `__pycache__` or `*.pyc` found.
- Line counts: `docs/formal-semantics.md` 239; `qualification/dependency-gap-report.md` 89; `tests/oracle/reference_oracle.py` 636; `tests/oracle/test_reference_oracle.py` 528; `tests/oracle/fixtures/cases.json` 304.

### 1.6 Mutation (sensitivity) runs

Method: each mutant copied `tests/` into `/tmp/mutants/<name>`, replaced one unique substring of `reference_oracle.py` with a defective variant (the script asserted exactly one occurrence), and ran `python3 -B -m unittest discover -s tests/oracle -p "test_*.py"` in that copy. A sensitive suite exits non-zero.

| Mutant | Injected defect | Exit | Result | Representative detection |
|---|---|---|---|---|
| M01 | UTF-16 member sort replaced by code-point (UTF-32) sort | 1 | 1 failure | `canonical_utf16_member_order` |
| M02 | Abstention on unresolved mandatory constraint removed | 1 | 2 failures | `constraints_unresolved_mandatory_abstains`; `gate_unresolved_mandatory_constraint_abstains` |
| M03 | Taint join disabled | 1 | 296 failures | `test_acyclic_random_specifications_match_naive_evaluation` |
| M04 | Cycle check disabled | 1 | 146 failures | `dag_self_loop_rejected`; `dag_two_node_cycle_rejected`; `gate_invalid_candidate_rejected` |
| M05 | Min-heap scheduler replaced by LIFO pop | 1 | 67 failures | `test_evaluation_is_invariant_under_task_reordering` |
| M06 | Duplicate-member rejection disabled | 1 | 2 failures | `json_duplicate_members_rejected`; `test_duplicate_members_and_nan_are_rejected` |
| M07 | Zero-divisor check removed | 1 | 3 errors | `test_compilation_preserves_value_and_runtime_failure`; `test_every_fixture_matches_expectation`; `test_reported_cycle_witnesses_are_genuine` |
| M08 | MODEQ weakened from equality to `>=` | 1 | 18 failures | `constraints_modeq_contradiction_unsat`; `test_satisfiability_matches_product_enumeration` |
| M09 | Integer square root returns one too many | 1 | 299 failures | `test_323_has_integer_square_root_17` |
| M10 | Control-character escapes removed | 1 | 1 failure, 189 errors | `test_round_trip_is_identity_on_canonical_text` |

Unmodified baseline in the same harness: `Ran 22 tests`, `OK`.

All ten mutants are detected. Each detection is a genuine assertion or exception, and none is a timeout.

## 2. Not executed, and why

- **TypeScript build, type-check and tests.** No project sources, `tsconfig.json`, package manifest or lockfile are present (G-01, G-04). tsc is present but was not run against any project.
- **pytest, ruff, mypy, flake8, pyflakes.** Not installed, and network egress is disabled (G-10, G-11). Static analysis beyond unittest and the mutation runs was not performed.
- **Locked dependency installation.** Network egress is disabled and no lockfile exists (G-10, G-04).
- **Compiler-to-oracle differential tests.** The compiler source is absent (G-01).
- **Native macOS ARM64 and Linux qualification.** No hardware in this environment (G-12).
- **Benchmarks.** Direct versus compiler-assisted inference, latency, memory and token estimates were not measured, because they require the compiler and frozen cases.
- **Clean archive reproducibility and runnable archive.** No archive was produced, because the M01 boundary was not reached.

## 3. Integrity notes

- The suite was strengthened after the first passing run, by the coverage assertions in section 1.4. No assertion was removed or relaxed.
- Fixture expectations were derived by hand from the arithmetic in `docs/formal-semantics.md`, and were not generated from oracle output. Two independent checks cross-verify the arithmetic facts: a sieve up to 10^6 (used in the primality and count tests) and `math.isqrt` (used in the square-root tests).
- Seeds are fixed: 20261224 and offsets 1 to 9.
- No file in the supplied governance material was modified.
- All runs used `-B`, so no bytecode was written into the work tree.
- The statement "the oracle is correct" is not made. The oracle is an executable specification of the fragment, checked by these tests and mutation runs. Its conformance to the compiler is unknown until differential tests can run.

## 4. Acceptance outcome for this pass

No gate is accepted. Status by gate is recorded in `qualification/dependency-gap-report.md` section 7. The governing next step is the maintainer's supply of the sanitized `src/`, `schemas/` and `LICENSE` archive, together with a baseline reconciliation and a networked or vendored dependency source.
