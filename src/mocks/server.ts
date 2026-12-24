import { createServer, type Server } from "node:http";
import { toCoreSubmission, type CoreSubmission } from "../adapters/aegismesh/index.js";
import { toCapabilityRequests } from "../adapters/ai-router/index.js";
import type { ExecutionPackage } from "../objects/types.js";
import { canonicalize, parseStrictJson } from "../canonical/jcs.js";
import { SCHEMA_DIR } from "../config/paths.js";
import { loadSchemaDirectory, type SchemaRegistry } from "../schema/validator.js";
import { layeredTopologicalSort } from "../verification/kernel.js";

export interface MockEvent {
  service: string;
  path: string;
  status: number;
  errors: string[];
}

export interface MockServices {
  server: Server;
  events: MockEvent[];
  // Only the test host can set the current revision. No HTTP registration route.
  expectPackage(pkg: ExecutionPackage): void;
  receipt(key: string): string | undefined;
  close(): Promise<void>;
}

const SCHEMA = (name: string) => `https://aqc.local/schemas/${name}.schema.json`;

function segmentVerbatim(text: string): string[] {
  return text.split(/\n+/).flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z])/)).map((s) => s.trim()).filter(Boolean);
}

export function createMockServices(registry: SchemaRegistry = loadSchemaDirectory(SCHEMA_DIR)): MockServices {
  const events: MockEvent[] = [];
  const proposals = new Map<string, string>();
  const expected = new Map<string, CoreSubmission>();
  const routes = new Map<string, string>();
  const expectPackage = (pkg: ExecutionPackage) => {
    const query = pkg.query_id;
    expected.delete(query);
    routes.delete(query);
    const core = toCoreSubmission(pkg);
    routes.set(query, canonicalize(toCapabilityRequests(pkg)));
    expected.set(query, core);
  };
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 16_777_216) {
        response.writeHead(413);
        response.end();
        return;
      }
      chunks.push(chunk as Buffer);
    }
    const path = new URL(request.url ?? "/", "http://mock").pathname;
    const reply = (service: string, status: number, body: unknown, errors: string[] = []) => {
      events.push({ service, path, status, errors });
      response.writeHead(status, { "content-type": "application/json", "x-synthetic-mock": "true" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "GET" && path === "/health") return reply("mock", 200, { status: "ok", synthetic: true });
    if (request.method !== "POST") return reply("mock", 405, { error: "method_not_allowed" });
    let body: unknown;
    try {
      body = parseStrictJson(new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks)), {maxBytes:16_777_216, maxDepth:64, maxValues:400000});
    } catch (error) {
      return reply("mock", 400, { error: "invalid_json", message: error instanceof Error ? error.message : "" });
    }
    const check = (schema: string, value: unknown) => registry.validate(SCHEMA(schema), value).map((e) => `${e.path} ${e.message}`);
    switch (path) {
      case "/aegismesh/core/v0/proposals": {
        const errors = check("integration-core-submission", body);
        if (errors.length > 0) return reply("aegismesh_core", 422, { error: "contract_violation", errors }, errors);
        const submission = body as CoreSubmission;
        const current = expected.get(submission.workload.metadata.query_id);
        if (!current || current.idempotency_key !== submission.idempotency_key) {
          return reply("aegismesh_core", 409, {error:"unknown_or_stale_revision"});
        }
        if (canonicalize(current) !== canonicalize(submission)) {
          return reply("aegismesh_core", 409, {error:"proposal_content_mismatch"});
        }
        const existing = proposals.get(submission.idempotency_key);
        if (existing) return reply("aegismesh_core", 200, { synthetic: true, proposal_id: existing, state: "pending_authorization", duplicate: true });
        proposals.set(submission.idempotency_key, submission.workload.metadata.proposal_id);
        return reply("aegismesh_core", 202, { synthetic: true, proposal_id: submission.workload.metadata.proposal_id, state: "pending_authorization", duplicate: false, note: "Synthetic mock: no policy evaluation, reservation, or execution occurs." });
      }
      case "/aegismesh/workforce/v0/task-graphs": {
        const errors = check("integration-workforce-graph", body);
        const graph = body as { nodes?: { node_id: string }[]; edges?: { from: string; to: string }[] };
        if (errors.length === 0) {
          const sorted = layeredTopologicalSort((graph.nodes ?? []).map((n) => n.node_id), (graph.edges ?? []).map((e) => [e.from, e.to] as const));
          if (!sorted.ok) errors.push(`graph rejected: ${sorted.error.code}`);
        }
        if (errors.length > 0) return reply("aegismesh_workforce", 422, { error: "contract_violation", errors }, errors);
        const serialized = canonicalize(graph);
        if (![...expected.values()].some(core => canonicalize(core.task_graph) === serialized)) {
          return reply("aegismesh_workforce", 409, {error:"unknown_or_stale_graph"});
        }
        return reply("aegismesh_workforce", 202, { synthetic: true, state: "received", node_count: graph.nodes?.length ?? 0 });
      }
      case "/ai-router/v0/capability-requests": {
        const items = Array.isArray(body) ? body : [body];
        const errors = items.flatMap((item, i) => check("integration-capability-request", item).map((e) => `[${i}] ${e}`));
        if (errors.length > 0) return reply("ai_router", 422, { error: "contract_violation", errors }, errors);
        if (![...routes.values()].includes(canonicalize(items))) {
          return reply("ai_router", 409, {error:"unknown_or_stale_capabilities"});
        }
        return reply("ai_router", 200, { synthetic: true, decisions: items.map((item) => ({ request_id: (item as { request_id: string }).request_id, status: "classified", dispatched: false })) });
      }
      case "/qwen/v1/chat/completions": {
        const errors = check("integration-qwen-chat-request", body);
        if (errors.length > 0) return reply("qwen", 422, { error: "contract_violation", errors }, errors);
        return reply("qwen", 200, { synthetic: true, id: "chatcmpl-synthetic", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "{\"synthetic\":true}" }, finish_reason: "stop" }], usage: null });
      }
      case "/provider/v1/chat/completions": {
        const messages = (body as { messages?: { role: string; content: string }[] }).messages ?? [];
        const userText = messages.find((m) => m.role === "user")?.content ?? "";
        return reply("provider", 200, { synthetic: true, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ segments: segmentVerbatim(userText) }) }, finish_reason: "stop" }] });
      }
      case "/mcp": {
        const rpc = body as { jsonrpc?: string; id?: unknown; method?: string; params?: { tools?: unknown[] } };
        if (rpc.jsonrpc !== "2.0" || rpc.method !== "aqc/validate_tools") return reply("mcp", 200, { jsonrpc: "2.0", id: rpc.id ?? null, error: { code: -32601, message: "method not found" } });
        const errors = (rpc.params?.tools ?? []).flatMap((tool, i) => check("integration-mcp-tool", tool).map((e) => `[${i}] ${e}`));
        return reply("mcp", 200, { jsonrpc: "2.0", id: rpc.id ?? null, result: { valid: errors.length === 0, errors, synthetic: true } }, errors);
      }
      default:
        return reply("mock", 404, { error: "not_found" });
    }
  });
  return { server, events, expectPackage, receipt: key => proposals.get(key), close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }) };
}
