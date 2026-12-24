import { createHash } from "node:crypto";

export class CanonicalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CanonicalizationError";
  }
}

function serializeNumber(value: number): string {
  if (!Number.isFinite(value)) throw new CanonicalizationError("non-finite number");
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new CanonicalizationError("integer exceeds IEEE-754 safe range");
  return Object.is(value, -0) ? "0" : String(value);
}

export function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      return serializeNumber(value);
    case "string":
      if (/[\uD800-\uDFFF]/u.test(value)) throw new CanonicalizationError("unpaired surrogate");
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return "[" + value.map((item) => canonicalize(item === undefined ? null : item)).join(",") + "]";
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
      return "{" + keys.map((key) => canonicalize(key) + ":" + canonicalize(record[key])).join(",") + "}";
    }
    default:
      throw new CanonicalizationError(`unsupported type ${typeof value}`);
  }
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function canonicalHash(value: unknown): string {
  return sha256Hex(canonicalize(value));
}

export interface StrictParseLimits {
  maxDepth: number;
  maxBytes: number;
  maxValues?: number;
}

export class StrictJsonError extends Error {
  constructor(message: string, readonly position: number) {
    super(`${message} at position ${position}`);
    this.name = "StrictJsonError";
  }
}

export function parseStrictJson(text: string, limits: StrictParseLimits = { maxDepth: 64, maxBytes: 1_048_576 }): unknown {
  if (Buffer.byteLength(text, "utf8") > limits.maxBytes) throw new StrictJsonError("document exceeds byte limit", 0);
  let index = 0;
  const fail = (message: string): never => {
    throw new StrictJsonError(message, index);
  };
  const skipWhitespace = () => {
    while (index < text.length && (text[index] === " " || text[index] === "\n" || text[index] === "\r" || text[index] === "\t")) index++;
  };
  const parseString = (): string => {
    if (text[index] !== '"') fail("expected string");
    const start = index;
    index++;
    while (index < text.length) {
      const char = text[index];
      if (char === '"') {
        index++;
        const decoded = JSON.parse(text.slice(start, index)) as string;
        if (/[\uD800-\uDFFF]/u.test(decoded)) fail("unpaired surrogate");
        return decoded;
      }
      if (char === "\\") index += 2;
      else {
        if (char.charCodeAt(0) < 0x20) fail("unescaped control character");
        index++;
      }
    }
    return fail("unterminated string");
  };
  const parseNumber = (): number => {
    const match = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(index));
    if (!match) return fail("invalid number");
    index += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) fail("non-finite number");
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) fail("unsafe integer");
    return value;
  };
  let remaining = limits.maxValues ?? 250_000;
  const parseValue = (depth: number): unknown => {
    if (--remaining < 0) fail("value count exceeded");
    if (depth > limits.maxDepth) fail("nesting depth exceeded");
    skipWhitespace();
    const char = text[index];
    if (char === "{") {
      index++;
      const result: Record<string, unknown> = Object.create(null);
      const seen = new Set<string>();
      skipWhitespace();
      if (text[index] === "}") {
        index++;
        return { ...result };
      }
      for (;;) {
        skipWhitespace();
        const key = parseString();
        if (seen.has(key)) fail(`duplicate key "${key}"`);
        if (key === "__proto__" || key === "constructor" || key === "prototype") fail(`forbidden key "${key}"`);
        seen.add(key);
        skipWhitespace();
        if (text[index] !== ":") fail("expected colon");
        index++;
        result[key] = parseValue(depth + 1);
        skipWhitespace();
        if (text[index] === ",") {
          index++;
          continue;
        }
        if (text[index] === "}") {
          index++;
          return { ...result };
        }
        fail("expected comma or closing brace");
      }
    }
    if (char === "[") {
      index++;
      const result: unknown[] = [];
      skipWhitespace();
      if (text[index] === "]") {
        index++;
        return result;
      }
      for (;;) {
        result.push(parseValue(depth + 1));
        skipWhitespace();
        if (text[index] === ",") {
          index++;
          continue;
        }
        if (text[index] === "]") {
          index++;
          return result;
        }
        fail("expected comma or closing bracket");
      }
    }
    if (char === '"') return parseString();
    if (text.startsWith("true", index)) {
      index += 4;
      return true;
    }
    if (text.startsWith("false", index)) {
      index += 5;
      return false;
    }
    if (text.startsWith("null", index)) {
      index += 4;
      return null;
    }
    return parseNumber();
  };
  const value = parseValue(0);
  skipWhitespace();
  if (index !== text.length) fail("trailing content");
  return value;
}
