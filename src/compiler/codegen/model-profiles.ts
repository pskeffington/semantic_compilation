import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "../../config/paths.js";

export type CapabilityStatus = "supported" | "unsupported" | "unverified" | "temporarily_unavailable";

export interface ModelProfile {
  name: string;
  display_name: string;
  prompt_format: "xml_tagged" | "markdown_sections";
  system_channel: string;
  context_window_tokens: number | null;
  capabilities: Record<string, CapabilityStatus>;
  notes: string;
}

const cache = new Map<string, Map<string, ModelProfile>>();

export function loadModelProfiles(unavailable = process.env.AQC_UNAVAILABLE_CAPABILITIES ?? ""): Map<string, ModelProfile> {
  const cached = cache.get(unavailable);
  if (cached) return cached;
  const document = JSON.parse(readFileSync(join(CONFIG_DIR, "model-profiles.json"), "utf8")) as { profiles: Record<string, Omit<ModelProfile, "name">> };
  const overrides = unavailable.split(",").map((entry) => entry.trim()).filter(Boolean).map((entry) => entry.split(":") as [string, string]);
  const profiles = new Map<string, ModelProfile>();
  for (const [name, profile] of Object.entries(document.profiles).sort(([a], [b]) => a.localeCompare(b))) {
    const capabilities = { ...profile.capabilities };
    for (const [profileName, capability] of overrides) if (profileName === name && capability in capabilities) capabilities[capability] = "temporarily_unavailable";
    profiles.set(name, { name, ...profile, capabilities });
  }
  cache.set(unavailable, profiles);
  return profiles;
}

export function getModelProfile(name: string): ModelProfile {
  const profile = loadModelProfiles().get(name);
  if (!profile) throw new Error(`unknown model profile "${name}"`);
  return profile;
}
