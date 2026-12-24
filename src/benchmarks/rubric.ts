import { readFileSync } from "node:fs";
import { sha256Hex } from "../canonical/jcs.js";
import type { ExecutionPackage } from "../objects/types.js";
import { verifyPackageIntegrity } from "../compiler/pipeline.js";
import type { TiktokenEncoding } from "js-tiktoken";

export interface Example {
  id:string; text:string; tasks:string[]; edges?:number[][]; constraints?:string[];
  context?:string; copies?:number; prefix?:string; repeat?:number; edit?:string;
  blocked?:string; quarantine?:string;
}

const document = readFileSync("fixtures/m5-v1.json","utf8");
export const corpusHash = sha256Hex(document);
if (corpusHash !== "fe361dd24b0d0da8a015b70cb48e9515ab77d3abdd8c7c6c5c03d865574d6181") throw Error("M5 v1 corpus changed");
export const corpus: {
  cases: Example[]; rounds:number; renderers:string[]; encodings:TiktokenEncoding[];
  minSavingPercent:number; maxP95ms:number; maxRssMiB:number;
} = JSON.parse(document);

export function source(c:Example) {
  return (c.prefix ?? "").repeat(c.repeat ?? 0) + c.text;
}

interface Field { id:string; text:string; kind?:string; also_ids?:string[] }
interface Payload {
  objective:string; requirements:Field[]; constraints:Field[]; contexts:Field[];
  inputs:{source:string}[]; proposed_steps:string[];
}

export function grade(c:Example, p:ExecutionPackage) {
  const failures = new Set<string>();
  const check = (ok:boolean, label:string) => { if (!ok) failures.add(label); };
  const provenance = new Set(p.provenance.map(item => item.provenance_id));
  const count = c.tasks.length;
  check(p.tasks.length === count && p.ir.requirements.length === count && p.compiled_prompts.length === count,"requirements");
  check(verifyPackageIntegrity(p) && p.query_id === p.ir.query.query_id,"integrity");
  check(p.state === (c.blocked ? "invalid" : "sealed") &&
    p.tasks.every(t => t.validation_status === (c.blocked ? "invalid" : "valid")),"decision");
  if (c.blocked) check(p.ir.ambiguities.some(a => a.kind === c.blocked && a.resolution === "unresolved"),"blocker");
  const expected = (c.edges ?? []).map(([a,b]) => [p.tasks[a]?.task_id,p.tasks[b]?.task_id]);
  const actual = p.dependency_graph.edges.map(e => [e.from_task_id,e.to_task_id]);
  const key = (pairs:unknown[][]) => pairs.map(pair => JSON.stringify(pair)).sort().join("|");
  check(key(expected) === key(actual),"graph");
  check(p.ir.constraints.length === (c.constraints ?? []).length,"constraints");
  for (const [i, phrase] of c.tasks.entries()) {
    const t = p.tasks[i], r = p.ir.requirements[i];
    if (!t || !r) continue;
    const prompt = p.compiled_prompts.find(m => m.task_id === t.task_id);
    if (!prompt) { failures.add("missing_prompt"); continue; }
    const data:Payload = JSON.parse(prompt.user.split("\n")[2]);
    check(r.text.toLowerCase().includes(phrase.toLowerCase()) && t.source_requirement_ids.includes(r.requirement_id) &&
      data.requirements.some(f => f.id === r.requirement_id && f.text === r.text) &&
      data.objective === t.objective && data.objective.toLowerCase().includes(phrase.toLowerCase()), "requirements");
    if (i === 0 && c.edit) check(data.objective === c.edit,"edit");
    check(r.spans.some(s => source(c).slice(s.start,s.end).includes(r.text)) &&
      [r,t].every(o => o.provenance.length && o.provenance.every(id => provenance.has(id))),"provenance");
    for (const fragment of c.constraints ?? []) {
      check(p.ir.constraints.some(k => k.text.includes(fragment) && t.constraints.includes(k.constraint_id) &&
        k.provenance.length > 0 && k.provenance.every(id => provenance.has(id)) && data.constraints.some(f => f.id === k.constraint_id && f.text === k.text)), "constraints");
    }
    const producers = expected.filter(([,to]) => to === t.task_id).map(([from]) => "task:"+from).sort();
    check(JSON.stringify(producers) === JSON.stringify(data.inputs.map(x => x.source).filter(s => s.startsWith("task:")).sort()),"bindings");
    const required = c.context ?? c.quarantine;
    if (required) {
      const refs = p.ir.contexts.filter(x => x.text.includes(required));
      check(refs.every(x => x.provenance.length > 0 && x.provenance.every(id => provenance.has(id))),"provenance");
      check(refs.length === (c.copies ?? 1) && refs.every(x =>
        data.inputs.some(f => f.source === "context:"+x.context_id) &&
        data.contexts.some(f => [f.id,...(f.also_ids ?? [])].includes(x.context_id) && f.text === x.text && f.kind === x.kind)),
        "context");
    }
    if (c.quarantine) check(data.contexts.some(f => f.kind === "quarantined" && f.text.includes(c.quarantine!)) &&
      ![prompt.system,data.objective,...data.proposed_steps].some(text => text.includes(c.quarantine!)),"quarantine");
  }
  return [...failures];
}
