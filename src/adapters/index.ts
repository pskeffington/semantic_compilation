import type { ExecutionPackage } from "../objects/types.js";
import { toCoreSubmission } from "./aegismesh/index.js";
import { toCapabilityRequests } from "./ai-router/index.js";
import { toMcpToolDescriptions } from "./mcp/index.js";
import { toQwenChatRequests } from "./qwen/index.js";

export const ADAPTER_STATUS = {
  aegismesh_types: { status: "implemented", verification: "synthetic_mock_only", upstream_contract: "provisional" },
  aegismesh_workforce: { status: "implemented", verification: "synthetic_mock_only", upstream_contract: "provisional" },
  aegismesh_core: { status: "implemented", verification: "synthetic_mock_only", upstream_contract: "provisional" },
  ai_router: { status: "implemented", verification: "synthetic_mock_only", upstream_contract: "provisional" },
  qwen: { status: "implemented", verification: "synthetic_mock_only", upstream_contract: "openai_compatible_unverified" },
  mcp: { status: "implemented", verification: "schema_only", upstream_contract: "mcp_2026_07_28_fields_unverified" },
} as const;

export function buildIntegrationBundle(pkg: ExecutionPackage, qwenModel = "qwen-local", expectedDigest = pkg.integrity.package_sha256) {
  const core = toCoreSubmission(pkg, expectedDigest);
  return {
    aegismesh_workload: structuredClone(core.workload),
    workforce_task_graph: structuredClone(core.task_graph),
    core_submission: core,
    ai_router_requests: toCapabilityRequests(pkg),
    qwen_requests: toQwenChatRequests(pkg, qwenModel, false),
    mcp_tools: toMcpToolDescriptions(pkg),
  };
}
