# P01 construction roadmap

Status: planning baseline, 2026-12-24. No migrated implementation has been qualified.

| Pass | Dependency | Deliverable | Acceptance | Status |
|---|---|---|---|---|
| M00-P01 | None | README and migration policy | Scope and ownership documented | REVIEW |
| M00-P02 | P01 | Private source inventory with pinned commits, file hashes and license review | Every candidate classified; destination access approved | BLOCKED |
| M01-P01 | M00 | Compiler baseline and locked dependencies | Original regression suite reproduced on macOS ARM64 and Linux | NOT STARTED |
| M01-P02 | M01-P01 | Versioned semantic IR and execution package | Schema, DAG, provenance and deterministic serialization tests pass | NOT STARTED |
| M02-P01 | M01 | Context preservation module | Mandatory constraints, evidence provenance and trust boundaries retained; overflow abstains | NOT STARTED |
| M03-P01 | M02 | Semantic validation and adversarial corpus | Unsupported interpretations abstain; independent oracle comparisons recorded | NOT STARTED |
| M04-P01 | M03 | P02/P03 interface fixtures | Consumers agree on version, digest, dependencies and error semantics | NOT STARTED |
| M05-P01 | M04 | Native qualification and release candidate | Clean builds, regression and security checks; independent review | NOT STARTED |

Construction order across projects: P01, P03, P02. Runtime order: P01, P02, P03. P01 owns compilation validity, not final response correctness or release authorization.

Each pass records source and destination commits, commands, platform, test outputs and deviations. Preserve previous accepted state on failure. The project maintainer owns acceptance; independent verification and security review are separate gates. No source retirement until explicit approval.
