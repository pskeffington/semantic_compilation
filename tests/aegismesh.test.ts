import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { buildIntegrationBundle } from "../src/adapters/index.js";
import { toCoreSubmission, ProposalError } from "../src/adapters/aegismesh/index.js";
import { compileQuery } from "../src/compiler/pipeline.js";
import { loadSchemaDirectory } from "../src/schema/validator.js";
import { createMockServices } from "../src/mocks/server.js";
import { submitFixture } from "../src/mocks/submission.js";
import { packageHash } from "../src/verification/validate.js";

const fixture = JSON.parse(readFileSync("fixtures/aegismesh-v1.json","utf8"));
const registry = loadSchemaDirectory("schemas");
const pkg = compileQuery({text:fixture.text}, registry);
const bundle = buildIntegrationBundle(pkg);
const proposal = bundle.core_submission;
const path = "/aegismesh/core/v0/proposals";
type Journal = Parameters<typeof submitFixture>[2];

test("offline compilation and projection preserve controller-only authority", t => {
  const network = t.mock.method(globalThis,"fetch", () => { throw Error("unexpected network call"); });
  const p = compileQuery({text:fixture.text},registry);
  const b = buildIntegrationBundle(p);
  assert.equal(network.mock.callCount(),0);
  assert.deepEqual(b.aegismesh_workload.authority,fixture.authority);
  assert.equal(b.core_submission.requested_state,"pending_authorization");
  assert.equal(b.core_submission.submission_kind,"proposal");
  assert.equal(b.core_submission.idempotency_key,p.integrity.package_sha256);
  assert.deepEqual(b.workforce_task_graph.delegation,fixture.delegation);
  assert.deepEqual(b.workforce_task_graph.edges,fixture.edges);
  assert.deepEqual(b.workforce_task_graph.execution_groups,fixture.groups);
  for (const node of b.workforce_task_graph.nodes) {
    assert.deepEqual(node.review,fixture.review);
    assert.ok(node.evidence_required.length && node.acceptance_criteria.length);
  }
  for (const task of b.aegismesh_workload.spec.tasks) {
    assert.equal(task.advisory_resources.memory_bytes,null);
    assert.equal(task.advisory_resources.gpu_required,null);
  }
  const first = b.ai_router_requests[0];
  assert.deepEqual(first.required_capabilities,fixture.required);
  assert.deepEqual(first.preferred_capabilities,fixture.preferred);
  assert.deepEqual(first.capability_status,fixture.capability_status);
  assert.ok(b.ai_router_requests.every(r => r.dispatch_authority === "none"));
  for (const [name, value] of Object.entries({
    "core-submission":b.core_submission, "workload-proposal":b.aegismesh_workload,
    "workforce-graph":b.workforce_task_graph, "capability-request":first,
  })) assert.deepEqual(registry.validate("https://aqc.local/schemas/integration-"+name+".schema.json",value),[]);
});

test("invalid, stale and internally inconsistent packages are rejected", () => {
  assert.throws(() => buildIntegrationBundle(compileQuery({text:"Translate it."},registry)),ProposalError);
  assert.throws(() => toCoreSubmission(pkg,"0".repeat(64)),ProposalError);
  const modified = structuredClone(pkg);
  modified.tasks[0].objective += " changed";
  assert.throws(() => toCoreSubmission(modified),ProposalError);
  for (const mutate of [
    (p:typeof pkg) => { p.tasks[1].dependencies = []; },
    (p:typeof pkg) => { p.validation = []; },
    (p:typeof pkg) => { p.capability_requirements.pop(); },
    (p:typeof pkg) => { p.tasks[0].validation_status = "pending"; },
  ]) {
    const p = structuredClone(pkg);
    mutate(p);
    p.integrity.package_sha256 = packageHash(p);
    assert.throws(() => buildIntegrationBundle(p),ProposalError);
  }
});

test("mock checks expected content before deduplication and never authorizes", async t => {
  const mock = createMockServices(registry);
  await new Promise<void>(resolve => mock.server.listen(0,"127.0.0.1",resolve));
  t.after(() => mock.close());
  const base = "http://127.0.0.1:" + (mock.server.address() as AddressInfo).port;
  const post = (body:unknown, route=path) => fetch(base+route, {method:"POST",body:JSON.stringify(body)});
  assert.equal((await post(proposal)).status,409);
  mock.expectPackage(pkg);
  assert.equal((await post({...proposal,requested_state:"execute"})).status,422);
  assert.equal((await post({...proposal,reservation:"forbidden"})).status,422);
  assert.equal((await post({...proposal,contract:"unsupported"})).status,422);
  assert.equal((await post(proposal,"/aegismesh/core/v0/execute")).status,404);
  const journal:Journal = [];
  let calls = 0;
  const dropped = async (payload:string) => {
    calls++;
    assert.equal(journal[0].outcome,"intent");
    const response = await post(JSON.parse(payload));
    assert.equal(response.status,202);
    throw Error("lost acknowledgement");
  };
  assert.equal(await submitFixture(proposal,dropped,journal,1),"unknown");
  assert.equal(await submitFixture(proposal,dropped,journal,1),"unknown");
  assert.equal(calls,1);
  assert.equal(mock.receipt(proposal.idempotency_key),proposal.workload.metadata.proposal_id);
  const replay = await post(proposal);
  assert.equal(replay.status,200);
  const receipt = JSON.parse(await replay.text());
  assert.deepEqual([receipt.duplicate,receipt.state],[true,"pending_authorization"]);
  const altered = structuredClone(proposal);
  altered.workload.spec.tasks[0].objective = "different";
  assert.equal((await post(altered)).status,409);
  const changed = compileQuery({text:fixture.text, overrides:[{task_id:"task-001",objective:"Analyze revised data"}]},registry);
  mock.expectPackage(changed);
  assert.equal((await post(proposal)).status,409);
  assert.equal((await post(bundle.workforce_task_graph,"/aegismesh/workforce/v0/task-graphs")).status,409);
  assert.equal((await post(bundle.ai_router_requests,"/ai-router/v0/capability-requests")).status,409);
  assert.equal((await post(toCoreSubmission(changed))).status,202);
});

test("only confirmed non-delivery permits a bounded retry of identical bytes", async () => {
  const attempts:string[] = [];
  const journal:Journal = [];
  const pending = {status:202,state:"pending_authorization",proposal_id:proposal.workload.metadata.proposal_id};
  const outcome = await submitFixture(proposal,async payload => {
    attempts.push(payload);
    return attempts.length === 1 ? "not_sent" : pending;
  },journal,1);
  assert.equal(outcome,"pending_authorization");
  assert.equal(attempts.length,2);
  assert.equal(attempts[0],attempts[1]);
  const exhausted:Journal = [];
  assert.equal(await submitFixture(proposal,async () => "not_sent",exhausted,1),"not_sent");
  assert.equal(exhausted.length,2);
  for (const reply of [{status:403},{status:503},{...pending,proposal_id:"other"},{...pending,state:"executing"}]) {
    const history:Journal = [];
    const expected = reply.status === 403 ? "rejected" : "unknown";
    assert.equal(await submitFixture(proposal,async () => reply,history,1),expected);
    assert.equal(history.length,1);
  }
});
