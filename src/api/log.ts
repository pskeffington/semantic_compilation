import { CREDENTIAL_PATTERNS } from "../compiler/parsing/lexicon.js";

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

export function redact(text: string): string {
  let result = text;
  for (const { kind, pattern } of CREDENTIAL_PATTERNS) result = result.replace(new RegExp(pattern.source, pattern.flags), `[REDACTED:${kind}]`);
  return result;
}

export class Logger {
  constructor(private readonly level: Level, private readonly sink: (line: string) => void = (line) => process.stdout.write(line + "\n")) {}

  log(level: Level, message: string, fields: Record<string, unknown> = {}): void {
    if (LEVELS[level] < LEVELS[this.level]) return;
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (["duration_ms", "status", "pid", "removed", "port"].includes(key) && typeof value === "number") safe[key] = value;
      if (key === "method" && typeof value === "string" && ["GET", "POST", "OPTIONS"].includes(value)) safe[key] = value;
      if (key === "request_id" && typeof value === "string" && /^[0-9a-f-]{36}$/.test(value)) safe[key] = value;
    }
    this.sink(JSON.stringify({ ts: new Date().toISOString(), level, msg: ["request", "atomic-query-compiler listening", "shutdown requested", "shutdown complete", "retention purge", "unhandled error"].includes(message) ? message : "event", ...safe }));
  }

  info(message: string, fields?: Record<string, unknown>): void {
    this.log("info", message, fields);
  }

  warn(message: string, fields?: Record<string, unknown>): void {
    this.log("warn", message, fields);
  }

  error(message: string, fields?: Record<string, unknown>): void {
    this.log("error", message, fields);
  }
}
