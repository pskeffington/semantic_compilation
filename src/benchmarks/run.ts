import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { canonicalize, sha256Hex } from "../canonical/jcs.js";
import { compileQuery, decompositionControl } from "../compiler/pipeline.js";
import { OPTIMIZATION_PROFILES, type OptimizationProfileName } from "../compiler/state.js";
import { estimateTokens } from "../compiler/parsing/lexicon.js";
import { loadSchemaDirectory } from "../schema/validator.js";
import { corpus, corpusHash, grade, source, type Example } from "./rubric.js";

type Mode = "raw" | "decomposition" | OptimizationProfileName;
const modes:Mode[] = ["raw","decomposition",...Object.keys(OPTIMIZATION_PROFILES) as OptimizationProfileName[]];
const registry = loadSchemaDirectory("schemas");
function render(c: Example, model_profile:string, mode:Mode) {
  const text = source(c);
  if (mode === "raw") return {payloads:[canonicalize({messages:[{role:"user",content:text +
    (c.edit ? "\nRevised first objective: " + c.edit : "")}]})], pkg:null};
  const request = {text, model_profile, overrides:c.edit ? [{task_id:"task-001", objective:c.edit}] : []};
  const pkg = mode === "decomposition" ? decompositionControl(request,registry) :
    compileQuery({...request,optimization_profile:mode},registry);
  const payloads = pkg.compiled_prompts.map(prompt => canonicalize({messages:[
    {role:"system",content:prompt.system},{role:"user",content:prompt.user},
  ]}));
  return {payloads,pkg};
}

function percentile(values:number[], q:number) {
  return +[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1].toFixed(4);
}

function measure(mode:Mode) {
  const rows = corpus.renderers.flatMap(renderer => corpus.cases.map(c => {
    const {payloads,pkg} = render(c,renderer,mode);
    return {renderer,id:c.id,payloads,errors:pkg ? grade(c,pkg) : [],samples:[] as number[],
      digest:pkg?.integrity.package_sha256 ?? sha256Hex(payloads[0])};
  }));
  for (let round=0;round<corpus.rounds;round++) {
    for (let i=0;i<rows.length;i++) {
      const row = rows[(i+round*5)%rows.length];
      const c = corpus.cases.find(item=>item.id===row.id)!;
      const start = performance.now();
      const {pkg,payloads} = render(c,row.renderer,mode);
      row.samples.push(+(performance.now()-start).toFixed(5));
      if ((pkg?.integrity.package_sha256 ?? sha256Hex(payloads[0])) !== row.digest ||
          JSON.stringify(payloads) !== JSON.stringify(row.payloads)) throw Error("Non-deterministic replay: "+row.id);
    }
  }
  const times = rows.flatMap(r=>r.samples);
  return {mode,rows,p50ms:percentile(times,.5),p95ms:percentile(times,.95),
    peakRssMiB:+(process.resourceUsage().maxRSS/1024).toFixed(2)};
}

async function benchmark() {
  const {getEncoding} = await import("js-tiktoken");
  const encoders = corpus.encodings.map(name => getEncoding(name));
  const runs = modes.map(mode => {
    const child = spawnSync(process.execPath,[process.argv[1],"--worker",mode],{encoding:"utf8",maxBuffer:16000000});
    if (child.status !== 0) throw Error(child.stderr || String(child.error ?? child.signal));
    const {rows,...metrics} = JSON.parse(child.stdout) as ReturnType<typeof measure>;
    const cases = rows.map(({payloads,...row})=>({
      ...row, prompts:payloads.length, bytes:payloads.reduce((n,p)=>n+Buffer.byteLength(p),0),
      estimated:payloads.reduce((n,p)=>n+estimateTokens(p),0),
      tokens:encoders.map(enc=>payloads.reduce((n,p)=>n+enc.encode(p,[],[]).length,0)),
    }));
    const totals = corpus.renderers.map(renderer=>{
      const subset=cases.filter(c=>c.renderer===renderer);
      return {renderer,estimated:subset.reduce((n,c)=>n+c.estimated,0),
        tokens:encoders.map((_,i)=>subset.reduce((n,c)=>n+c.tokens[i],0))};
    });
    const failures=cases.filter(c=>c.errors.length).map(c=>[c.renderer,c.id,c.errors]);
    return {...metrics,totals,failures,cases};
  });
  const baseline=runs[1];
  const summary=runs.map(({cases,failures,...m},idx)=>{
    const savings=m.totals.flatMap((t,r)=>t.tokens.map((n,i)=>100*(1-n/baseline.totals[r].tokens[i])));
    const quality=failures.length===0;
    const performanceOk=m.p95ms<=corpus.maxP95ms && m.peakRssMiB<=corpus.maxRssMiB;
    const worst=Math.min(...savings);
    const status=idx===0?"reference":!quality?"quality_rejected":!performanceOk?"resource_rejected":
      idx===1?"control":worst>=corpus.minSavingPercent?"accepted":"no_gain";
    const excludingLong = (rows:typeof cases, renderer:string, i:number) => rows.reduce((n,c)=>
      n+(c.renderer===renderer && c.id!=="long-context" ? c.tokens[i] : 0),0);
    const sensitivity = corpus.renderers.flatMap(renderer=>corpus.encodings.map((_,i)=>
      100*(1-excludingLong(cases,renderer,i)/excludingLong(baseline.cases,renderer,i))));
    return {...m,status,failures,qualityPassed:idx ? cases.length-failures.length : null,
      minSavingWithoutLongPct:idx<2?null:+Math.min(...sensitivity).toFixed(3),minSavingPct:idx<2?null:+worst.toFixed(3)};
  });
  const pass=summary[1].status==="control" && summary.some(r=>r.status==="accepted") &&
    summary.every(r=>r.status!=="quality_rejected" && r.status!=="resource_rejected");
  const meta={corpusHash,rubricHash:sha256Hex(readFileSync("src/benchmarks/rubric.ts","utf8")),platform:process.platform,arch:process.arch,node:process.version,
    revision:process.env.GITHUB_SHA ?? null, encodings:corpus.encodings,tokenizer:"js-tiktoken@1.0.21",
    estimate:"chars_div_4_v1",rounds:corpus.rounds,pass};
  mkdirSync("dist/benchmark",{recursive:true});
  writeFileSync("dist/benchmark/results.json",JSON.stringify({...meta,summary,runs},null,2)+"\n");
  console.log("M5_RESULT "+JSON.stringify({...meta,summary}));
  if (!pass) process.exitCode=1;
}
if (process.argv[2]==="--worker") {
  const mode=process.argv[3] as Mode;
  if (!modes.includes(mode)) throw Error("Unknown benchmark variant");
  process.stdout.write(JSON.stringify(measure(mode)));
} else await benchmark();
