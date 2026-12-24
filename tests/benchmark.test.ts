import assert from "node:assert/strict";
import test from "node:test";
import { corpus, grade, source } from "../src/benchmarks/rubric.js";
import { compileQuery, decompositionControl } from "../src/compiler/pipeline.js";
import { OPTIMIZATION_PROFILES, type OptimizationProfileName } from "../src/compiler/state.js";
import { packageHash } from "../src/verification/validate.js";
import { loadSchemaDirectory } from "../src/schema/validator.js";
import { buildIntegrationBundle } from "../src/adapters/index.js";
import { ProposalError } from "../src/adapters/aegismesh/index.js";

const registry = loadSchemaDirectory("schemas");
test("rubric rejects losses even after recomputing package integrity", () => {
  for (const [id,label] of [["quantity","constraints"],["negation","constraints"],
    ["sequence","bindings"],["single","requirements"],["long-context","context"],
    ["fan-in","graph"],["context","provenance"]]) {
    const c = corpus.cases.find(x=>x.id===id)!;
    const p = compileQuery({text:source(c)},registry);
    assert.deepEqual(grade(c,p),[]);
    const prompt = p.compiled_prompts.at(-1)!;
    const lines = prompt.user.split("\n");
    const data = JSON.parse(lines[2]);
    if (label==="graph") p.dependency_graph.edges.pop();
    else if (label==="provenance") p.ir.contexts[0].provenance=[];
    else if (label==="context") data.contexts[0].also_ids.pop();
    else if (label==="bindings") data.inputs=[];
    else data[label]=[];
    lines[2]=JSON.stringify(data);
    prompt.user=lines.join("\n");
    p.integrity.package_sha256=packageHash(p);
    assert.ok(grade(c,p).includes(label),id);
  }
});

test("decomposition retains repeated context and has a distinct identity",()=>{
  const request={text:source(corpus.cases.find(c=>c.id==="long-context")!)};
  const control=decompositionControl(request,registry);
  assert.notEqual(control.package_id,compileQuery(request,registry).package_id);
  assert.equal(JSON.parse(control.compiled_prompts[0].user.split("\n")[2]).contexts.length,20);
});

test("P04 proposal invariants survive every profile and renderer",()=>{
  const keys=new Set<string>();
  for (const optimization_profile of Object.keys(OPTIMIZATION_PROFILES) as OptimizationProfileName[])
    for (const model_profile of corpus.renderers) for (const c of corpus.cases) {
      const p=compileQuery({text:source(c),optimization_profile,model_profile,
        overrides:c.edit?[{task_id:"task-001",objective:c.edit}]:[]},registry);
      if (c.blocked) {
        assert.throws(()=>buildIntegrationBundle(p),ProposalError);
        continue;
      }
      const digest=packageHash(p);
      const {core_submission:s,ai_router_requests:routes}=buildIntegrationBundle(p,"qwen-local",digest);
      const g=s.task_graph, w=s.workload;
      for (const d of [s.idempotency_key,s.package_ref.package_sha256,w.metadata.package_sha256,g.package_sha256])
        assert.equal(d,digest);
      assert.equal(s.requested_state,"pending_authorization");
      assert.deepEqual(w.authority,{state:"proposed",requires_authorization:true,policy_evaluation:"pending",reservation:null});
      assert.equal(g.delegation.max_depth,1);
      const ids=p.tasks.map(t=>t.task_id);
      assert.deepEqual(g.nodes.map(n=>n.node_id),ids);
      assert.deepEqual(w.spec.tasks.map(t=>t.task_ref),ids);
      assert.deepEqual(routes.map(r=>r.task_id),ids);
      assert.ok(routes.every(r=>r.dispatch_authority==="none" && r.context_estimate_tokens.basis==="estimated"));
      for (const [i,t] of w.spec.tasks.entries()) {
        const key="aqc."+digest+"."+t.task_ref;
        assert.ok(key.length<=128 && !keys.has(key));
        keys.add(key);
        assert.deepEqual(t.depends_on.slice().sort(),g.edges.filter(e=>e.to===t.task_ref).map(e=>e.from).sort());
        assert.equal(t.objective,g.nodes[i].objective);
        assert.deepEqual(g.nodes[i].output_schema,p.tasks[i].output_schema);
        assert.deepEqual(g.nodes[i].review,{independent:true,reviewer_must_differ_from_executor:true});
        assert.equal(t.advisory_resources.basis,"estimated");
        assert.equal(t.advisory_resources.gpu_required,null);
        assert.equal(t.advisory_resources.memory_bytes,null);
      }
    }
});
