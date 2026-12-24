import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function locateRoot(): string {
  let directory = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth++) {
    const manifest = join(directory, "package.json");
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, "utf8")) as { name?: string }).name === "semantic-compilation") return directory;
    directory = dirname(directory);
  }
  throw new Error("repository root not found");
}

export const REPO_ROOT = process.env.SEMANTIC_COMPILATION_ROOT ?? process.env.AQC_ROOT ?? locateRoot();
export const SCHEMA_DIR = join(REPO_ROOT, "schemas");
export const CONFIG_DIR = join(REPO_ROOT, "configs");
export const DASHBOARD_DIR = join(REPO_ROOT, "dist", "dashboard");
export const OPENAPI_PATH = join(REPO_ROOT, "api", "openapi.json");
export const MIGRATIONS_DIR = join(REPO_ROOT, "persistence", "migrations", "sqlite");
