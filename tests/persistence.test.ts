import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createService } from "../src/api/server.js";
import { loadConfig } from "../src/config/env.js";
import { RevisionConflict } from "../src/persistence/store.js";
import { verifyPackageIntegrity } from "../src/compiler/pipeline.js";

test("SQLite survives restart, rejects stale writes and exports the selected revision", async t => {
  const directory = mkdtempSync(join(tmpdir(), "aqc-history-"));
  const dbPath = join(directory, "test.sqlite");
  const start = async () => {
    const service = createService({...loadConfig({}), dbPath, logLevel:"error"}, {
      provider: {name:"offline", available:false, segment: async () => { throw Error("unexpected remote call"); }},
    });
    await new Promise<void>(resolve => service.server.listen(0,"127.0.0.1",resolve));
    const base = "http://127.0.0.1:" + (service.server.address() as AddressInfo).port;
    const request = async (path:string, body?:unknown, expected = 200) => {
      const response = await fetch(base + path, body === undefined ? {} : {
        method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body),
      });
      const result = JSON.parse(await response.text());
      assert.equal(response.status, expected, path + " " + (result.error?.code ?? ""));
      return result;
    };
    return {service, request};
  };
  let app = await start();
  t.after(async () => {
    await app.service.close();
    rmSync(directory, { recursive:true, force:true });
  });
  const migrations = (await app.request("/ready")).migrations;
  assert.ok(migrations.includes("001_initial.sql"));
  const query = await app.request("/v1/queries",{text:"Analyze the data. Then summarize the results."},201);
  const id = query.query.query_id;
  const root = "/v1/queries/" + id;
  const first = await app.request(root+"/compile",{});
  const old = first.compilation.compilation_id;
  const edit = {base_compilation_id:old,task_overrides:[{task_id:"task-001",objective:"Analyze revised data"}]};
  const second = await app.request(root+"/validate",edit);
  assert.notEqual(first.package.integrity.package_sha256, second.package.integrity.package_sha256);
  assert.equal((await app.request(root+"/validate",edit,409)).error.code,"revision_conflict");
  await app.service.close();
  app = await start();
  assert.deepEqual((await app.request("/ready")).migrations,migrations);
  const history = await app.request(root);
  assert.deepEqual(history.compilations.map((c:{sequence:number}) => c.sequence), [2,1]);
  assert.ok(!("overrides" in history.latest_compilation) && !("package_json" in history.latest_compilation));
  for (const result of [first,second]) {
    const suffix = "?revision="+result.compilation.compilation_id;
    const review = await app.request(root+"/review"+suffix);
    const exported = await app.request(root+"/export"+suffix);
    assert.deepEqual(review.package,result.package);
    assert.deepEqual(exported,result.package);
    assert.ok(verifyPackageIntegrity(exported));
  }
  await app.request(root+"/export?format=integration&revision="+old,undefined,409);
  const bundle = await app.request(root+"/export?format=integration&revision="+second.compilation.compilation_id);
  assert.equal(bundle.core_submission.idempotency_key,second.package.integrity.package_sha256);
  const invalid = await app.request("/v1/queries",{text:"Translate it."},201);
  const other = "/v1/queries/"+invalid.query.query_id;
  await app.request(other+"/compile",{});
  assert.equal((await app.request(other+"/review")).package.state,"invalid");
  await app.request(other+"/export",undefined,409);
  await app.request(other+"/review?revision="+old,undefined,404);
  const store = app.service.store;
  const latest = store.latestCompilation(id)!;
  const next = {...latest, compilation_id:"cmp-aaaaaaaaaaaaaaaa"};
  assert.throws(() => store.saveCompilation(next,old),RevisionConflict);
  const control = new DatabaseSync(dbPath);
  try {
    control.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'audit failed'); END;");
    assert.throws(() => store.saveCompilation(next,latest.compilation_id),/audit failed/);
    assert.equal(store.compilation(id,next.compilation_id),null);
    assert.equal(store.latestCompilation(id)?.sequence,2);
    assert.equal(control.prepare("PRAGMA integrity_check").get()?.integrity_check,"ok");
  } finally { control.close(); }
});
