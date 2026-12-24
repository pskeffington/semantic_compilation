# Controlled migration

The destination is public. Programmatic migration is authorized. Exclude credentials, secure data, sensitive infrastructure details and unsanitized logs. Review licenses and sensitive content before import. Source repositories remain unchanged.

## Candidate classes

| Asset | Disposition |
|---|---|
| Query parsing, intent and constraint extraction, decomposition | P01 core |
| Typed task graph, schema validation, canonical serialization | P01 core; shared versioned interfaces |
| Context ingestion, mandatory retention, evidence provenance, safe compaction | P01 candidate; preserve trust boundaries |
| Model-specific budget allocation, strategy search, routing and scheduling | P02 |
| Independent result verification, release authority, audit calibration | P03 |
| Compiler structural checks | P01; never substitute for P03 |
| Historical benchmarks and fixtures | Preserve provenance; re-run before acceptance |
| UI, persistence and provider adapters | Review dependencies; retain only necessary P01 functionality |

## Migration procedure

1. Approve destination visibility and source licensing.
2. Pin source revisions; inventory tracked files, blob hashes, dependencies and licenses in a private ledger.
3. Reproduce each source baseline before modifying it. Record failures without weakening tests.
4. Import the minimal coherent compiler slice with its schemas, fixtures, tests and lockfiles. Preserve original license notices and provenance.
5. Compare supplemental implementations by content and behavior; do not copy duplicate trees.
6. Import context semantics after dependency and license review; separate runtime optimization and final verification.
7. Freeze versioned contracts and negative fixtures. Validate on macOS ARM64 for the current research track. Linux qualification is deferred; retain portability assets and historical evidence.
8. Obtain independent review before promotion. Keep original repositories intact.

For every imported file record source repository, commit, path, blob hash, destination path, license, disposition and validation evidence. Never copy generated build directories, databases, secrets or unreviewed logs. Initial source slice recovered at repository root; see PROVENANCE.json. Complete dependency recovery and independent screening remain pending.
