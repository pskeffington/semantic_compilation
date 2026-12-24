import { ProposalError } from "../adapters/aegismesh/index.js";
import { BudgetError, POLICY, checkBudget } from "../compiler/limits.js";
import type { Schema } from "../schema/validator.js";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { canonicalize, parseStrictJson, sha256Hex, StrictJsonError } from "../canonical/jcs.js";
import { loadModelProfiles } from "../compiler/codegen/model-profiles.js";
import { CompilationError, compileQuery, INTEGRATION_CONTRACTS, queryIdFor, verifyPackageIntegrity, type TaskOverride } from "../compiler/pipeline.js";
import { normalizeInput } from "../compiler/parsing/segment.js";
import { OPTIMIZATION_PROFILES, type OptimizationProfileName } from "../compiler/state.js";
import { DASHBOARD_DIR, OPENAPI_PATH, SCHEMA_DIR } from "../config/paths.js";
import type { ServiceConfig } from "../config/env.js";
import { ADAPTER_STATUS, buildIntegrationBundle } from "../adapters/index.js";
import { OpenAICompatibleSegmentationProvider, ProviderError, providerConfigFromEnv, type SemanticProvider } from "../adapters/providers/semantic-provider.js";
import { COMPILER_VERSION, IMPLEMENTATION_ORIGIN, IR_VERSION, PACKAGE_SCHEMA, SCHEMA_VERSION, TASK_CONTRACT, type ExecutionPackage } from "../objects/types.js";
import { RevisionConflict, Store, type CompilationRecord } from "../persistence/store.js";
import { loadSchemaDirectory, type SchemaRegistry } from "../schema/validator.js";
import { structuralChecks } from "../verification/validate.js";
import { packageToMarkdown } from "./export.js";
import { Logger } from "./log.js";

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: unknown = null, readonly headers: Record<string, string> = {}) {
    super(message);
    this.name = "HttpError";
  }
}

interface RequestContext {
  request: IncomingMessage;
  response: ServerResponse;
  requestId: string;
  params: string[];
  url: URL;
  operation?: Operation;
}

interface Operation {
  parameters: { name: string; in: string; schema: Schema }[];
  responses: Record<string, { content: Record<string, { schema: Schema }> }>;
}
type Handler = (context: RequestContext) => Promise<void> | void;

interface StoredOptions {
  task_overrides: TaskOverride[];
  segments: string[] | null;
}

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "cache-control": "no-store",
};

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
};

export interface ServiceDependencies {
  registry?: SchemaRegistry;
  logger?: Logger;
  provider?: SemanticProvider;
  store?: Store;
}

export interface Service {
  server: Server;
  store: Store;
  registry: SchemaRegistry;
  close(): Promise<void>;
}

export function createService(config: ServiceConfig, dependencies: ServiceDependencies = {}): Service {
  const registry = dependencies.registry ?? loadSchemaDirectory(SCHEMA_DIR);
  const logger = dependencies.logger ?? new Logger(config.logLevel);
  const store = dependencies.store ?? new Store(config.dbPath, config.retentionDays);
  const provider = dependencies.provider ?? new OpenAICompatibleSegmentationProvider(providerConfigFromEnv());
  const ephemeralText = new Map<string, string>();
  const buckets = new Map<string, { tokens: number; updated: number }>();
  const purged = store.purgeExpired();
  if (purged > 0) logger.info("retention purge", { removed: purged });
  const purgeTimer = setInterval(() => store.purgeExpired(), 3_600_000);
  purgeTimer.unref();
  const limits = { maxQueryChars: config.maxQueryChars, maxUnits: config.maxUnits, maxTasks: config.maxTasks };

  const api = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as { paths: Record<string, Record<string, Operation>> };
  const send = (context: RequestContext, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const media = headers["content-type"]?.split(";")[0] ?? "application/json";
    const schema = context.operation?.responses[status]?.content[media]?.schema;
    const value = media === "application/json" && typeof body === "string" ? JSON.parse(body) : body;
    checkBudget(value, POLICY.outputBytes * 2, 400000);
    if (schema === undefined || registry.validateInline(schema, value).length) {
      throw new HttpError(500, "response_invalid", "Response failed the published API contract");
    }
    const payload = typeof body === "string" ? body : JSON.stringify(body);
    context.response.writeHead(status, { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8", "x-request-id": context.requestId, ...headers });
    context.response.end(payload);
  };

  const readJson = async (context: RequestContext, schemaId: string | null): Promise<Record<string, unknown>> => {
    const length = Number(context.request.headers["content-length"] ?? "0");
    if (length > config.maxBodyBytes) throw new HttpError(413, "payload_too_large", `request body exceeds ${config.maxBodyBytes} bytes`, { limit: config.maxBodyBytes });
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of context.request) {
      total += (chunk as Buffer).length;
      if (total > config.maxBodyBytes) throw new HttpError(413, "payload_too_large", `request body exceeds ${config.maxBodyBytes} bytes`, { limit: config.maxBodyBytes });
      chunks.push(chunk as Buffer);
    }
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); }
    catch { throw new HttpError(400, "invalid_utf8", "Invalid UTF-8"); }
    if (text.trim() === "") {
      if (schemaId && (registry.get(schemaId) as { required?: string[] }).required?.length) throw new HttpError(400, "empty_body", "request body is required");
      return {};
    }
    const contentType = String(context.request.headers["content-type"] ?? "");
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) throw new HttpError(415, "unsupported_media_type", "content-type must be application/json");
    let parsed: unknown;
    try {
      parsed = parseStrictJson(text, { maxDepth: 32, maxBytes: config.maxBodyBytes, maxValues: 16384 });
    } catch (error) {
      throw new HttpError(400, "invalid_json", error instanceof StrictJsonError ? error.message : "malformed JSON");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new HttpError(400, "invalid_json", "request body must be a JSON object");
    if (schemaId) {
      const errors = registry.validate(schemaId, parsed);
      if (errors.length > 0) throw new HttpError(422, "request_validation_failed", "request does not match its schema", errors.slice(0, 20));
    }
    return parsed as Record<string, unknown>;
  };

  const requireQuery = (id: string) => {
    if (!/^query-[0-9a-f]{16}$/.test(id)) throw new HttpError(400, "invalid_identifier", "query identifier is malformed");
    const record = store.getQuery(id);
    if (!record) throw new HttpError(404, "query_not_found", `query ${id} does not exist`);
    return record;
  };

  const requireCompilation = (id: string, revision?: string | null): { record: CompilationRecord; pkg: ExecutionPackage } => {
    requireQuery(id);
    const record = revision ? store.compilation(id, revision) : store.latestCompilation(id);
    if (revision && !record) throw new HttpError(404, "unknown_revision", "Revision not found for this query");
    if (!record) throw new HttpError(409, "not_compiled", `query ${id} has not been compiled`);
    try {
      const pkg = parseStrictJson(record.package_json, {maxBytes: POLICY.outputBytes, maxDepth: 64}) as ExecutionPackage;
      if (pkg.query_id === id && pkg.integrity.package_sha256 === record.package_sha256 &&
          verifyPackageIntegrity(pkg) && !registry.validate("https://aqc.local/schemas/execution-package.schema.json", pkg).length) {
        return { record, pkg };
      }
    } catch { /* corrupted records are never rendered */ }
    throw new HttpError(409, "integrity_mismatch", "Stored package failed integrity verification");
  };

  const summary = (record: CompilationRecord) => {
    const { package_json: _omitted, overrides: _private, ...rest } = record;
    return rest;
  };

  const runCompile = async (queryId: string, options: { optimization_profile: OptimizationProfileName; model_profile: string; semantic_provider: string; task_overrides: TaskOverride[]; segments: string[] | null }, base?: string) => {
    const query = store.getQuery(queryId)!;
    const text = query.query_text ?? ephemeralText.get(queryId);
    if (text === undefined) throw new HttpError(410, "query_text_unavailable", "query text was not retained (AQC_STORE_QUERY_TEXT=false) and is no longer in memory");
    let segments = options.segments;
    if (options.semantic_provider === "openai_compatible" && segments === null) {
      if (!provider.available) throw new HttpError(409, "provider_unavailable", "LLM-assisted segmentation is not configured; use semantic_provider=deterministic");
      segments = (await provider.segment(normalizeInput(text).text)).segments;
    }
    if (options.task_overrides.some(o => [o.objective, ...(o.instructions ?? [])].some(t => t && normalizeInput(t).redactions.length))) {
      throw new HttpError(422, "sensitive_edit", "Remove credentials from task edits");
    }
    const pkg = compileQuery({ text, optimization_profile: options.optimization_profile, model_profile: options.model_profile, overrides: options.task_overrides, semantic_provider: options.semantic_provider, segments: segments ?? undefined }, registry, limits);
    const stored: StoredOptions = { task_overrides: options.task_overrides, segments };
    const record = store.saveCompilation({
      compilation_id: `cmp-${sha256Hex(`${pkg.integrity.package_sha256}:${Date.now()}:${randomUUID()}`).slice(0, 16)}`,
      query_id: queryId,
      status: pkg.state === "sealed" ? "sealed" : "invalid",
      optimization_profile: options.optimization_profile,
      model_profile: options.model_profile,
      semantic_provider: options.semantic_provider,
      overrides: [stored],
      package_id: pkg.package_id,
      package_sha256: pkg.integrity.package_sha256,
      package_json: JSON.stringify(pkg),
    }, base);
    return { record, pkg };
  };

  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [
    { method: "GET", pattern: /^\/health$/, handler: (c) => send(c, 200, { status: "ok", service: "atomic-query-compiler", version: COMPILER_VERSION }) },
    {
      method: "GET",
      pattern: /^\/ready$/,
      handler: (c) => {
        const checks = { database: false, schemas: registry.ids().length > 0, model_profiles: false, dashboard_assets: existsSync(join(DASHBOARD_DIR, "index.html")) };
        try {
          checks.database = store.ping();
        } catch {
          checks.database = false;
        }
        try {
          checks.model_profiles = loadModelProfiles().size > 0;
        } catch {
          checks.model_profiles = false;
        }
        const ready = checks.database && checks.schemas && checks.model_profiles;
        send(c, ready ? 200 : 503, { status: ready ? "ready" : "not_ready", checks, migrations: store.migrations() });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/capabilities$/,
      handler: (c) => {
        const models = Object.fromEntries([...loadModelProfiles().values()].map((p) => [p.name, { display_name: p.display_name, prompt_format: p.prompt_format, context_window_tokens: p.context_window_tokens, capabilities: p.capabilities, notes: p.notes }]));
        send(c, 200, {
          service: "atomic-query-compiler",
          version: COMPILER_VERSION,
          origin: IMPLEMENTATION_ORIGIN,
          schema_version: SCHEMA_VERSION,
          ir_version: IR_VERSION,
          package_schema: PACKAGE_SCHEMA,
          task_contract: TASK_CONTRACT,
          optimization_profiles: Object.values(OPTIMIZATION_PROFILES).map((p) => ({ name: p.name, description: p.description })),
          model_profiles: models,
          semantic_providers: { deterministic: { available: true, status: "implemented" }, openai_compatible: { available: provider.available, status: "implemented_optional" } },
          adapters: ADAPTER_STATUS,
          integration_contracts: INTEGRATION_CONTRACTS,
          verification: { structural_kernel: "typescript_runtime_checks", rust_kernel: "source_only_not_built", rattle_antt: "unsupported_in_this_build", semantic_evaluation: "heuristic_empirical" },
          execution_authority: "none: packages are proposed workloads requiring downstream authorization",
          limits: { max_body_bytes: config.maxBodyBytes, max_query_chars: config.maxQueryChars, max_units: config.maxUnits, max_tasks: Math.min(config.maxTasks, POLICY.tasks), compilation: POLICY, rate_limit_per_minute: config.rateLimitPerMinute },
        });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries$/,
      handler: (c) => {
        const limit = Math.min(Math.max(Number(c.url.searchParams.get("limit") ?? "50") || 50, 1), 200);
        send(c, 200, { queries: store.listQueries(limit) });
      },
    },
    {
      method: "POST",
      pattern: /^\/v1\/queries$/,
      handler: async (c) => {
        const body = await readJson(c, "https://aqc.local/schemas/query-create-request.schema.json");
        const text = body.text as string;
        if (text.length > config.maxQueryChars) throw new HttpError(413, "query_too_large", `query exceeds ${config.maxQueryChars} characters`, { limit: config.maxQueryChars });
        if (text.trim() === "") throw new HttpError(400, "empty_query", "query text is empty");
        const id = queryIdFor(text);
        const { record, created } = store.createQuery(id, sha256Hex(text), config.storeQueryText ? text : null, text.length, (body.metadata as Record<string, string>) ?? {});
        if (!config.storeQueryText) ephemeralText.set(id, text);
        const { query_text: _omitted, ...publicRecord } = record;
        send(c, created ? 201 : 200, { query: publicRecord, created }, { location: `/v1/queries/${id}` });
      },
    },
    {
      method: "POST",
      pattern: /^\/v1\/queries\/([^/]+)\/compile$/,
      handler: async (c) => {
        requireQuery(c.params[0]);
        const body = await readJson(c, "https://aqc.local/schemas/compile-request.schema.json");
        const result = await runCompile(c.params[0], {
          optimization_profile: (body.optimization_profile as OptimizationProfileName) ?? config.defaultOptimizationProfile,
          model_profile: (body.model_profile as string) ?? config.defaultModelProfile,
          semantic_provider: (body.semantic_provider as string) ?? "deterministic",
          task_overrides: [],
          segments: null,
        });
        send(c, 200, { compilation: summary(result.record), package: result.pkg });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries\/([^/]+)$/,
      handler: (c) => {
        const query = requireQuery(c.params[0]);
        const { query_text: _omitted, ...publicRecord } = query;
        const history = store.listCompilations(query.query_id);
        send(c, 200, { query: publicRecord, latest_compilation: history[0] ?? null, compilations: history });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries\/([^/]+)\/objects$/,
      handler: (c) => {
        const { record, pkg } = requireCompilation(c.params[0]);
        send(c, 200, { query_id: pkg.query_id, compilation_id: record.compilation_id, ir: pkg.ir, capability_requirements: pkg.capability_requirements, resource_estimates: pkg.resource_estimates, provenance: pkg.provenance, optimization_records: pkg.optimization_records });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries\/([^/]+)\/tasks$/,
      handler: (c) => {
        const { record, pkg } = requireCompilation(c.params[0]);
        send(c, 200, { query_id: pkg.query_id, compilation_id: record.compilation_id, tasks: pkg.tasks, compiled_prompts: pkg.compiled_prompts, baseline_prompt: pkg.baseline_prompt });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries\/([^/]+)\/graph$/,
      handler: (c) => {
        const { record, pkg } = requireCompilation(c.params[0]);
        send(c, 200, { query_id: pkg.query_id, compilation_id: record.compilation_id, nodes: pkg.tasks.map((t) => ({ task_id: t.task_id, category: t.category, objective: t.objective, parallelizable: t.parallelizable })), edges: pkg.dependency_graph.edges, topological_order: pkg.topological_order, parallel_groups: pkg.parallel_groups });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries\/([^/]+)\/validation$/,
      handler: (c) => {
        const { record, pkg } = requireCompilation(c.params[0]);
        send(c, 200, { query_id: pkg.query_id, compilation_id: record.compilation_id, state: pkg.state, validation: pkg.validation, semantic_evaluation: pkg.semantic_evaluation, integrity: { ...pkg.integrity, verified: verifyPackageIntegrity(pkg) } });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries\/([^/]+)\/review$/,
      handler: (c) => {
        const { record, pkg } = requireCompilation(c.params[0], c.url.searchParams.get("revision"));
        send(c, 200, { compilation: summary(record), package: pkg, integrity_verified: true });
      },
    },
    {
      method: "GET",
      pattern: /^\/v1\/queries\/([^/]+)\/export$/,
      handler: (c) => {
        const { pkg } = requireCompilation(c.params[0], c.url.searchParams.get("revision"));
        if (pkg.state !== "sealed" || pkg.validation.some(check => check.status === "failed")) {
          throw new HttpError(409, "unvalidated_package", "Resolve validation failures before export");
        }
        const format = c.url.searchParams.get("format") ?? "json";
        if (format === "json") send(c, 200, canonicalize(pkg), { "content-disposition": `attachment; filename="${pkg.package_id}.json"`, "x-package-sha256": pkg.integrity.package_sha256 });
        else if (format === "markdown") send(c, 200, packageToMarkdown(pkg), { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${pkg.package_id}.md"` });
        else if (format === "integration") {
          const current = store.latestCompilation(pkg.query_id);
          if (!current || (c.url.searchParams.has("revision") && current.compilation_id !== c.url.searchParams.get("revision"))) {
            throw new ProposalError("Only the current compilation may be proposed");
          }
          send(c, 200, buildIntegrationBundle(pkg, "qwen-local", current.package_sha256), { "content-disposition": `attachment; filename="${pkg.package_id}.integration.json"` });
        }
        else throw new HttpError(400, "unsupported_format", "format must be json, markdown, or integration");
      },
    },
    {
      method: "POST",
      pattern: /^\/v1\/queries\/([^/]+)\/validate$/,
      handler: async (c) => {
        const { record, pkg } = requireCompilation(c.params[0]);
        const body = await readJson(c, "https://aqc.local/schemas/validate-request.schema.json");
        const overrides = (body.task_overrides as TaskOverride[] | undefined) ?? [];
        if (overrides.length === 0) {
          const checks = structuralChecks(pkg, registry);
          const integrityVerified = verifyPackageIntegrity(pkg);
          const valid = pkg.state === "sealed" && integrityVerified && checks.every((check) => check.status !== "failed");
          send(c, 200, { query_id: pkg.query_id, compilation_id: record.compilation_id, revalidated: true, recompiled: false, valid, integrity_verified: integrityVerified, package_sha256: pkg.integrity.package_sha256, checks });
          return;
        }
        if (body.base_compilation_id && body.base_compilation_id !== record.compilation_id) {
          throw new RevisionConflict("A newer revision exists. Reopen history before editing.");
        }
        const previous = (record.overrides[0] as StoredOptions | undefined) ?? { task_overrides: [], segments: null };
        const merged = new Map<string, TaskOverride>(previous.task_overrides.map((o) => [o.task_id, { ...o }]));
        for (const override of overrides) merged.set(override.task_id, { ...(merged.get(override.task_id) ?? {}), ...override });
        const result = await runCompile(pkg.query_id, { optimization_profile: record.optimization_profile as OptimizationProfileName, model_profile: record.model_profile, semantic_provider: record.semantic_provider, task_overrides: [...merged.values()].sort((a, b) => a.task_id.localeCompare(b.task_id)), segments: previous.segments }, record.compilation_id);
        send(c, 200, { query_id: pkg.query_id, previous_compilation_id: record.compilation_id, compilation: summary(result.record), revalidated: true, recompiled: true, valid: result.pkg.state === "sealed", package: result.pkg });
      },
    },
    { method: "GET", pattern: /^\/openapi\.json$/, handler: (c) => send(c, 200, readFileSync(OPENAPI_PATH, "utf8")) },
  ];

  const allowRequest = (address: string): boolean => {
    const now = Date.now();
    const bucket = buckets.get(address) ?? { tokens: config.rateLimitPerMinute, updated: now };
    bucket.tokens = Math.min(config.rateLimitPerMinute, bucket.tokens + ((now - bucket.updated) / 60000) * config.rateLimitPerMinute);
    bucket.updated = now;
    if (bucket.tokens < 1) {
      buckets.set(address, bucket);
      return false;
    }
    bucket.tokens -= 1;
    buckets.set(address, bucket);
    if (buckets.size > 10000) buckets.clear();
    return true;
  };

  const errorBody = (requestId: string, code: string, message: string, details: unknown) => ({ error: { code, message, details, request_id: requestId } });

  const server = createServer(async (request, response) => {
    const started = process.hrtime.bigint();
    const requestId = randomUUID();
    const url = URL.parse(request.url ?? "/", "http://localhost") ?? new URL("http://localhost/invalid");
    const context: RequestContext = { request, response, requestId, params: [], url };
    const origin = request.headers.origin;
    const corsHeaders: Record<string, string> = origin && config.allowedOrigins.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, x-request-id", vary: "origin" } : {};
    try {
      if (!allowRequest(request.socket.remoteAddress ?? "unknown")) throw new HttpError(429, "rate_limited", "too many requests", null, { "retry-after": "60" });
      if (request.method === "OPTIONS") {
        response.writeHead(204, { ...SECURITY_HEADERS, ...corsHeaders });
        response.end();
        return;
      }
      if (request.method === "GET" && config.serveDashboard && STATIC_FILES[url.pathname]) {
        const asset = STATIC_FILES[url.pathname];
        const path = join(DASHBOARD_DIR, asset.file);
        if (!existsSync(path)) throw new HttpError(404, "dashboard_not_built", "dashboard assets are missing; run scripts/build.sh");
        response.writeHead(200, { ...SECURITY_HEADERS, "content-type": asset.type, "x-request-id": requestId });
        response.end(readFileSync(path));
        return;
      }
      const candidates = routes.filter((route) => route.pattern.test(url.pathname));
      if (candidates.length === 0) throw new HttpError(404, "not_found", `no route for ${url.pathname}`);
      const route = candidates.find((candidate) => candidate.method === request.method);
      if (!route) throw new HttpError(405, "method_not_allowed", `${request.method} is not allowed on ${url.pathname}`, null, { allow: [...new Set(candidates.map((r) => r.method))].join(", ") });
      const path = url.pathname.replace(/^\/v1\/queries\/[^/]+/, "/v1/queries/{id}");
      const operation = api.paths[path]?.[route.method.toLowerCase()];
      if (!operation) throw new HttpError(500, "missing_contract", "Missing API contract");
      context.operation = operation;
      context.params = (route.pattern.exec(url.pathname) ?? []).slice(1);
      const query = (operation.parameters ?? []).filter(p => p.in === "query");
      for (const [name, value] of url.searchParams) {
        const param = query.find(p => p.name === name);
        const parsed = name === "limit" && /^\d+$/.test(value) ? Number(value) : value;
        if (!param || url.searchParams.getAll(name).length !== 1 || registry.validateInline(param.schema, parsed).length)
          throw new HttpError(400, "invalid_parameter", "Invalid or repeated query parameter");
      }
      (operation.parameters ?? []).filter(p => p.in === "path").forEach((p, i) => {
        if (registry.validateInline(p.schema, context.params[i]).length) throw new HttpError(400, "invalid_identifier", "Invalid path parameter");
      });
      for (const [key, value] of Object.entries(corsHeaders)) response.setHeader(key, value);
      await route.handler(context);
    } catch (error) {
      let status = 500;
      let body = errorBody(requestId, "internal_error", "internal server error", null);
      let headers: Record<string, string> = {};
      if (error instanceof ProposalError) {
        status = 409;
        body = errorBody(requestId, "proposal_rejected", error.message, null);
      } else if (error instanceof RevisionConflict) {
        status = 409;
        body = errorBody(requestId, "revision_conflict", error.message, null);
      } else if (error instanceof BudgetError) {
        status = 413;
        body = errorBody(requestId, "budget_exceeded", error.message, null);
      } else if (error instanceof HttpError) {
        status = error.status;
        body = errorBody(requestId, error.code, error.message, error.details);
        headers = error.headers;
      } else if (error instanceof CompilationError) {
        const statusByCode: Record<string, number> = { empty_query: 400, unknown_profile: 400, unknown_model_profile: 400, query_too_large: 413, too_many_segments: 413, too_many_tasks: 413, dependency_cycle: 422, dangling_dependency: 422, unknown_task: 422, provider_output_rejected: 502 };
        status = statusByCode[error.code] ?? 422;
        body = errorBody(requestId, error.code, error.message, error.details);
      } else if (error instanceof ProviderError) {
        status = error.code === "provider_unavailable" ? 409 : 502;
        body = errorBody(requestId, error.code, error.message, null);
      } else logger.error("unhandled error", { request_id: requestId, error: error instanceof Error ? error.message : String(error) });
      if (registry.validate("https://aqc.local/schemas/error-response.schema.json", body).length) {
        status = 500;
        body = errorBody(requestId, "internal_error", "internal server error", null);
      }
      if (!response.headersSent) {
        response.writeHead(status, { ...SECURITY_HEADERS, ...corsHeaders, "content-type": "application/json; charset=utf-8", "x-request-id": requestId, ...headers });
        response.end(JSON.stringify(body));
      } else response.end();
    } finally {
      logger.info("request", { request_id: requestId, method: request.method, path: url.pathname, status: response.statusCode, duration_ms: Number(process.hrtime.bigint() - started) / 1e6 });
    }
  });
  server.requestTimeout = config.requestTimeoutMs;
  server.headersTimeout = Math.min(config.requestTimeoutMs, 60000);
  server.maxHeadersCount = 64;

  return {
    server,
    store,
    registry,
    close: () =>
      new Promise((resolve) => {
        clearInterval(purgeTimer);
        server.close(() => {
          store.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
