"""Run from built AQC with a pinned P04 checkout path. Uses only in-memory SQLite."""
import json
from pathlib import Path
import sqlite3
import subprocess
import sys

migrations = sorted((Path(sys.argv[1]) / "p04/reservation-harness/migrations").glob("*.sql"))
if [f.name[:3] for f in migrations] != [f"{i:03}" for i in range(1, 10)]:
    raise ValueError("Review the P04 migration set before continuing")

script = """
import {compileQuery} from './dist/src/compiler/pipeline.js';
import {OPTIMIZATION_PROFILES} from './dist/src/compiler/state.js';
import {corpus,source} from './dist/src/benchmarks/rubric.js';
import {loadSchemaDirectory} from './dist/src/schema/validator.js';
import {toCoreSubmission} from './dist/src/adapters/aegismesh/index.js';
const registry=loadSchemaDirectory('schemas');
for (const optimization_profile of Object.keys(OPTIMIZATION_PROFILES))
  for (const model_profile of corpus.renderers) for (const c of corpus.cases) {
    if (c.blocked) continue;
    const pkg=compileQuery({text:source(c),optimization_profile,model_profile,
      overrides:c.edit?[{task_id:'task-001',objective:c.edit}]:[]},registry);
    const s=toCoreSubmission(pkg);
    console.log(JSON.stringify([s.package_ref.package_sha256,s.workload.spec.tasks,s.task_graph.edges]));
  }
"""
rows = subprocess.check_output(["node", "--input-type=module", "-e", script], text=True).splitlines()
if len(rows) != 168:
    raise ValueError("Expected 168 sealed packages")

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
for path in migrations:
    db.executescript(path.read_text())
# Disabled dummy profile and unit demands exercise relational constraints only.
db.execute("INSERT INTO profiles(digest,enabled) VALUES (?,0)", ("0" * 64,))
expected = set()
tasks = 0
for row in rows:
    digest, workload, edges = json.loads(row)
    prefix = "aqc." + bytes.fromhex(digest).hex() + "."
    for task in workload:
        key = prefix + task["task_ref"]
        db.execute("INSERT INTO tasks(id,profile,cpu,memory,disk) VALUES (?,?,1,1,1)", (key, "0" * 64))
        tasks += 1
        try:
            db.execute("INSERT INTO approval_actions(task,granted) VALUES (?,1)", (key,))
        except sqlite3.IntegrityError as error:
            if str(error) != "manifest required":
                raise
        else:
            raise ValueError("Manifest gate missing")
    for task in workload:
        for dep in task["depends_on"]:
            db.execute("INSERT INTO dependencies(task,dependency) VALUES (?,?)",
                       (prefix + task["task_ref"], prefix + dep))
    expected.update((prefix + edge["to"], prefix + edge["from"]) for edge in edges)

if set(db.execute("SELECT task,dependency FROM dependencies")) != expected:
    raise ValueError("Projected dependency mismatch")
for table in ("approval_actions", "scheduling_queue", "attempts", "execution_manifests"):
    if db.execute(f"SELECT 1 FROM {table}").fetchone():
        raise ValueError(table)
print(f"PASS {len(rows)} packages, {tasks} manifest refusals, {len(expected)} dependencies")
