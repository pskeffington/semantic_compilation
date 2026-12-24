import { getModelProfile, type CapabilityStatus } from "../../compiler/codegen/model-profiles.js";
import type { ExecutionPackage } from "../../objects/types.js";
import { INTEGRATION_CONTRACTS } from "../../compiler/pipeline.js";

export interface CapabilityRequest {
  contract: string;
  provisional: true;
  request_id: string;
  task_id: string;
  required_capabilities: string[];
  preferred_capabilities: string[];
  model_profile_hint: string;
  output_contract_mode: string;
  context_estimate_tokens: { value: number; basis: "estimated" };
  gpu_required: boolean | null;
  capability_status: Record<string, CapabilityStatus>;
  dispatch_authority: "none";
}

export function toCapabilityRequests(pkg: ExecutionPackage): CapabilityRequest[] {
  const profile = getModelProfile(pkg.compiler.model_profile);
  return pkg.tasks.map((task) => {
    const capabilities = pkg.capability_requirements.filter((cap) => cap.task_id === task.task_id);
    const prompt = pkg.compiled_prompts.find((p) => p.task_id === task.task_id)!;
    return {
      contract: INTEGRATION_CONTRACTS.ai_router_contract,
      provisional: true,
      request_id: `route-${pkg.integrity.package_sha256.slice(0, 12)}-${task.task_id}`,
      task_id: task.task_id,
      required_capabilities: capabilities.filter((cap) => cap.level === "required").map((cap) => cap.capability),
      preferred_capabilities: capabilities.filter((cap) => cap.level === "preferred").map((cap) => cap.capability),
      model_profile_hint: pkg.compiler.model_profile,
      output_contract_mode: prompt.output_contract_mode,
      context_estimate_tokens: { value: prompt.token_estimate.input_tokens, basis: "estimated" },
      gpu_required: task.resource_estimate.gpu_required,
      capability_status: Object.fromEntries(capabilities.map(({capability}) => [capability,
        Object.hasOwn(profile.capabilities, capability) ? profile.capabilities[capability] : "unverified"])),
      dispatch_authority: "none",
    };
  });
}
