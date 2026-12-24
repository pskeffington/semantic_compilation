import { isAbsolute, join } from "node:path";
import type { OptimizationProfileName } from "../compiler/state.js";
import { REPO_ROOT } from "./paths.js";

export interface ServiceConfig {
  host: string;
  port: number;
  dbPath: string;
  retentionDays: number;
  maxBodyBytes: number;
  maxQueryChars: number;
  maxUnits: number;
  maxTasks: number;
  rateLimitPerMinute: number;
  requestTimeoutMs: number;
  storeQueryText: boolean;
  serveDashboard: boolean;
  logLevel: "debug" | "info" | "warn" | "error";
  defaultModelProfile: string;
  defaultOptimizationProfile: OptimizationProfileName;
  allowedOrigins: string[];
}

function integer(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`configuration value ${value} outside [${min}, ${max}]`);
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  const dbPath = env.AQC_DB_PATH ?? "data/aqc.sqlite";
  return {
    host: env.AQC_HOST ?? "127.0.0.1",
    port: integer(env.AQC_PORT, 8787, 0, 65535),
    dbPath: dbPath === ":memory:" || isAbsolute(dbPath) ? dbPath : join(REPO_ROOT, dbPath),
    retentionDays: integer(env.AQC_RETENTION_DAYS, 30, 1, 3650),
    maxBodyBytes: integer(env.AQC_MAX_BODY_BYTES, 262144, 1024, 16_777_216),
    maxQueryChars: integer(env.AQC_MAX_QUERY_CHARS, 32768, 16, 1_000_000),
    maxUnits: integer(env.AQC_MAX_UNITS, 400, 1, 10000),
    maxTasks: integer(env.AQC_MAX_TASKS, 200, 1, 5000),
    rateLimitPerMinute: integer(env.AQC_RATE_LIMIT_PER_MINUTE, 120, 1, 100000),
    requestTimeoutMs: integer(env.AQC_REQUEST_TIMEOUT_MS, 15000, 100, 600000),
    storeQueryText: (env.AQC_STORE_QUERY_TEXT ?? "true") !== "false",
    serveDashboard: (env.AQC_SERVE_DASHBOARD ?? "true") !== "false",
    logLevel: (["debug", "info", "warn", "error"].includes(env.AQC_LOG_LEVEL ?? "") ? env.AQC_LOG_LEVEL : "info") as ServiceConfig["logLevel"],
    defaultModelProfile: env.AQC_DEFAULT_MODEL_PROFILE ?? "claude",
    defaultOptimizationProfile: (env.AQC_DEFAULT_OPTIMIZATION_PROFILE ?? "balanced") as OptimizationProfileName,
    allowedOrigins: (env.AQC_ALLOWED_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean),
  };
}
