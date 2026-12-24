import { createReadStream } from "node:fs";
import { POLICY, BudgetError } from "../compiler/limits.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { buildIntegrationBundle } from "../adapters/index.js";
import { packageToMarkdown } from "../api/export.js";
import { Logger } from "../api/log.js";
import { createService } from "../api/server.js";
import { canonicalize, parseStrictJson } from "../canonical/jcs.js";
import { loadModelProfiles } from "../compiler/codegen/model-profiles.js";
import { compileQuery, verifyPackageIntegrity } from "../compiler/pipeline.js";
import { OPTIMIZATION_PROFILES, type OptimizationProfileName } from "../compiler/state.js";
import { loadConfig } from "../config/env.js";
import { REPO_ROOT, SCHEMA_DIR } from "../config/paths.js";
import { createMockServices } from "../mocks/server.js";
import type { ExecutionPackage } from "../objects/types.js";
import { loadSchemaDirectory } from "../schema/validator.js";

function argument(args: string[], name: string, fallback: string | null = null): string | null {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}

async function readBounded(file: string | null, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of file ? createReadStream(file) : process.stdin) {
    total += chunk.length;
    if (total > limit) throw new BudgetError("CLI input bytes");
    chunks.push(chunk as Buffer);
  }
  return new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks));
}

async function request(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any; text: string }> {
  const response = await fetch(`${base}${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function demo(): Promise<number> {
  const outDir = process.env.AQC_DEMO_OUT ?? join(REPO_ROOT, "dist", "demo");
  mkdirSync(outDir, { recursive: true });
  const config = { ...loadConfig(), dbPath: ":memory:", port: 0, host: "127.0.0.1", logLevel: "error" as const };
  const service = createService(config, { logger: new Logger("error") });
  const mocks = createMockServices(service.registry);
  await new Promise<void>((resolve) => service.server.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => mocks.server.listen(0, "127.0.0.1", resolve));
  const api = `http://127.0.0.1:${(service.server.address() as AddressInfo).port}`;
  const mock = `http://127.0.0.1:${(mocks.server.address() as AddressInfo).port}`;
  const steps: { step: string; ok: boolean; detail: string }[] = [];
  const step = (name: string, ok: boolean, detail: string) => {
    steps.push({ step: name, ok, detail });
    process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}\n`);
  };
  try {
    const text = readFileSync(join(REPO_ROOT, "fixtures", "demo-query.txt"), "utf8");
    const health = await request(api, "GET", "/health");
    step("health", health.status === 200, `HTTP ${health.status}`);
    const created = await request(api, "POST", "/v1/queries", { text, metadata: { source: "demo" } });
    const queryId = created.json?.query?.query_id as string;
    step("create_query", created.status === 201 && typeof queryId === "string", `HTTP ${created.status} ${queryId}`);
    const compiled = await request(api, "POST", `/v1/queries/${queryId}/compile`, { optimization_profile: "scientific_research", model_profile: "claude" });
    const pkg = compiled.json?.package as ExecutionPackage;
    step("compile", compiled.status === 200 && pkg?.state === "sealed", `HTTP ${compiled.status}, state ${pkg?.state}, ${pkg?.tasks.length} tasks, ${pkg?.dependency_graph.edges.length} edges, sha256 ${pkg?.integrity.package_sha256.slice(0, 16)}`);
    writeFileSync(join(outDir, "package.json"), canonicalize(pkg));
    const graph = await request(api, "GET", `/v1/queries/${queryId}/graph`);
    step("graph", graph.status === 200, `groups ${JSON.stringify(graph.json?.parallel_groups)}`);
    const validation = await request(api, "GET", `/v1/queries/${queryId}/validation`);
    const failedChecks = (validation.json?.validation ?? []).filter((v: { status: string }) => v.status === "failed").length;
    step("validation", validation.status === 200 && validation.json?.integrity?.verified === true && failedChecks === 0, `${validation.json?.validation?.length} checks, ${failedChecks} failed, integrity ${validation.json?.integrity?.verified}`);
    const edited = await request(api, "POST", `/v1/queries/${queryId}/validate`, { task_overrides: [{ task_id: "task-001", instructions: ["Limit the review to peer-reviewed trials with published protocols."] }] });
    const editedPkg = edited.json?.package as ExecutionPackage | undefined;
    const editedTask = editedPkg?.tasks.find((t) => t.task_id === "task-001");
    step("edit_revalidate", edited.status === 200 && edited.json?.recompiled === true && editedPkg?.state === "sealed" && editedTask?.validation_status === "valid" && editedPkg.integrity.package_sha256 !== pkg.integrity.package_sha256, `new sha256 ${editedPkg?.integrity.package_sha256.slice(0, 16)}, task-001 ${editedTask?.validation_status}`);
    const cycle = await request(api, "POST", `/v1/queries/${queryId}/validate`, { task_overrides: [{ task_id: "task-001", dependencies: [editedPkg?.topological_order.at(-1) ?? "task-001"] }] });
    step("cycle_rejected", cycle.status === 422, `HTTP ${cycle.status} ${cycle.json?.error?.code}`);
    const markdown = await request(api, "GET", `/v1/queries/${queryId}/export?format=markdown`);
    writeFileSync(join(outDir, "package.md"), markdown.text);
    step("export_markdown", markdown.status === 200 && markdown.text.startsWith("# AQC execution package"), `${markdown.text.length} bytes`);
    const latest = editedPkg ?? pkg;
    mocks.expectPackage(latest);
    const bundle = buildIntegrationBundle(latest);
    writeFileSync(join(outDir, "integration-bundle.json"), JSON.stringify(bundle, null, 2));
    const core = await request(mock, "POST", "/aegismesh/core/v0/proposals", bundle.core_submission);
    step("aegismesh_core_mock", core.status === 202 && core.json?.state === "pending_authorization", `HTTP ${core.status} ${core.json?.state}`);
    const replay = await request(mock, "POST", "/aegismesh/core/v0/proposals", bundle.core_submission);
    step("aegismesh_core_idempotent", replay.status === 200 && replay.json?.duplicate === true, `HTTP ${replay.status} duplicate=${replay.json?.duplicate}`);
    const workforce = await request(mock, "POST", "/aegismesh/workforce/v0/task-graphs", bundle.workforce_task_graph);
    step("workforce_mock", workforce.status === 202, `HTTP ${workforce.status}`);
    const router = await request(mock, "POST", "/ai-router/v0/capability-requests", bundle.ai_router_requests);
    step("ai_router_mock", router.status === 200, `HTTP ${router.status}, ${router.json?.decisions?.length} decisions`);
    const qwen = await request(mock, "POST", "/qwen/v1/chat/completions", bundle.qwen_requests[0]);
    step("qwen_mock", qwen.status === 200, `HTTP ${qwen.status}`);
    const mcp = await request(mock, "POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "aqc/validate_tools", params: { tools: bundle.mcp_tools } });
    step("mcp_mock", mcp.status === 200 && mcp.json?.result?.valid === true, `valid=${mcp.json?.result?.valid}`);
    const registry = service.registry;
    const matrix: string[] = [];
    let allSealed = true;
    for (const model of loadModelProfiles().keys()) for (const profile of Object.keys(OPTIMIZATION_PROFILES) as OptimizationProfileName[]) {
      const result = compileQuery({ text, optimization_profile: profile, model_profile: model }, registry);
      if (result.state !== "sealed" || !verifyPackageIntegrity(result)) allSealed = false;
      matrix.push(`${model}/${profile}:${result.state}:${result.tasks.length}`);
    }
    step("profile_matrix", allSealed, `${matrix.length} model x optimization combinations sealed`);
    const first = compileQuery({ text }, registry).integrity.package_sha256;
    const second = compileQuery({ text }, registry).integrity.package_sha256;
    step("deterministic_replay", first === second, `${first.slice(0, 16)} == ${second.slice(0, 16)}`);
  } finally {
    await mocks.close();
    await service.close();
  }
  writeFileSync(join(outDir, "demo-report.json"), JSON.stringify({ steps, passed: steps.every((s) => s.ok) }, null, 2));
  const passed = steps.every((s) => s.ok);
  process.stdout.write(`${passed ? "DEMO PASSED" : "DEMO FAILED"} (${steps.filter((s) => s.ok).length}/${steps.length}); artifacts in ${outDir}\n`);
  return passed ? 0 : 1;
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  const registry = loadSchemaDirectory(SCHEMA_DIR);
  switch (command) {
    case "compile": {
      const text = await readBounded(argument(args, "file"), POLICY.inputBytes);
      const pkg = compileQuery({ text, optimization_profile: (argument(args, "profile", "balanced") as OptimizationProfileName), model_profile: argument(args, "model", "claude")! }, registry);
      const format = argument(args, "format", "json");
      if (format === "markdown") process.stdout.write(packageToMarkdown(pkg) + "\n");
      else if (format === "summary") process.stdout.write(JSON.stringify({ state: pkg.state, package_sha256: pkg.integrity.package_sha256, tasks: pkg.tasks.map((t) => ({ task_id: t.task_id, category: t.category, objective: t.objective, dependencies: t.dependencies })), parallel_groups: pkg.parallel_groups }, null, 2) + "\n");
      else process.stdout.write(canonicalize(pkg) + "\n");
      return pkg.state === "sealed" ? 0 : 2;
    }
    case "verify-package": {
      const file = args[0];
      if (!file) throw new Error("usage: aqc verify-package <package.json>");
      const pkg = parseStrictJson(await readBounded(file, POLICY.outputBytes), { maxDepth: 64, maxBytes: POLICY.outputBytes, maxValues: POLICY.values }) as ExecutionPackage;
      const ok = !registry.validate("https://aqc.local/schemas/execution-package.schema.json", pkg).length && verifyPackageIntegrity(pkg);
      process.stdout.write(JSON.stringify({ integrity_verified: ok, package_sha256: ok ? pkg.integrity.package_sha256 : null }) + "\n");
      return ok ? 0 : 1;
    }
    case "demo":
      return demo();
    default:
      process.stderr.write("usage: aqc <compile [--file f] [--profile p] [--model m] [--format json|markdown|summary] | verify-package <file> | demo>\n");
      return 64;
  }
}

main().then((code) => process.exit(code), (error) => {
  process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
