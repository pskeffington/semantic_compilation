import type { ExecutionPackage } from "../../objects/types.js";

export interface QwenChatRequest {
  model: string;
  messages: { role: "system" | "user"; content: string }[];
  temperature: number;
  max_tokens: number | null;
  response_format?: { type: "json_schema"; json_schema: { name: string; schema: Record<string, unknown>; strict: boolean } };
  metadata: { aqc_task_id: string; aqc_package_sha256: string; structured_output_status: "unverified" };
}

export function toQwenChatRequests(pkg: ExecutionPackage, model: string, requestStructuredOutput: boolean): QwenChatRequest[] {
  return pkg.topological_order.map((taskId) => {
    const task = pkg.tasks.find((t) => t.task_id === taskId)!;
    const prompt = pkg.compiled_prompts.find((p) => p.task_id === taskId)!;
    const request: QwenChatRequest = {
      model,
      messages: [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ],
      temperature: 0,
      max_tokens: task.resource_estimate.output_tokens,
      metadata: { aqc_task_id: taskId, aqc_package_sha256: pkg.integrity.package_sha256, structured_output_status: "unverified" },
    };
    if (requestStructuredOutput) request.response_format = { type: "json_schema", json_schema: { name: taskId.replace(/-/g, "_"), schema: task.output_schema, strict: true } };
    return request;
  });
}
