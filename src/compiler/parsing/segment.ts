import type { ChangeRecord, Span } from "../../objects/types.js";
import { CREDENTIAL_PATTERNS } from "./lexicon.js";

export interface NormalizationResult {
  text: string;
  changes: ChangeRecord[];
  redactions: { kind: string; count: number }[];
}

export function normalizeInput(raw: string): NormalizationResult {
  const changes: ChangeRecord[] = [];
  let text = raw.normalize("NFC");
  if (text !== raw) changes.push({ op: "unicode_nfc", subject_id: "query", detail: "applied Unicode NFC normalization" });
  const replaceAll = (pattern: RegExp, replacement: string, op: string, detail: string) => {
    const count = (text.match(pattern) ?? []).length;
    if (count > 0) {
      text = text.replace(pattern, replacement);
      changes.push({ op, subject_id: "query", detail: `${detail} (${count})` });
    }
  };
  replaceAll(/\r\n?/g, "\n", "line_endings", "normalized line endings");
  replaceAll(/[\u200B-\u200D\u2060\uFEFF]/g, "", "zero_width_removed", "removed zero-width characters");
  replaceAll(/[\u202A-\u202E\u2066-\u2069]/g, "", "bidi_controls_removed", "removed bidirectional control characters");
  replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "", "control_removed", "removed control characters");
  replaceAll(/\t/g, " ", "tabs_expanded", "replaced tabs with spaces");
  replaceAll(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ", "spaces_normalized", "normalized Unicode spaces");
  const redactions: { kind: string; count: number }[] = [];
  for (const { kind, pattern } of CREDENTIAL_PATTERNS) {
    const count = (text.match(pattern) ?? []).length;
    if (count > 0) {
      text = text.replace(pattern, `[REDACTED:${kind}]`);
      redactions.push({ kind, count });
      changes.push({ op: "credential_redacted", subject_id: "query", detail: `redacted ${count} ${kind} value(s); values are not retained` });
    }
  }
  const lines = text.split("\n").map((line) => line.replace(/ {2,}/g, " ").trim());
  const collapsed: string[] = [];
  for (const line of lines) if (line !== "" || (collapsed.length > 0 && collapsed[collapsed.length - 1] !== "")) collapsed.push(line);
  while (collapsed.length > 0 && collapsed[collapsed.length - 1] === "") collapsed.pop();
  const rebuilt = collapsed.join("\n");
  if (rebuilt !== text) changes.push({ op: "whitespace_collapsed", subject_id: "query", detail: "collapsed redundant whitespace and blank lines" });
  return { text: rebuilt, changes, redactions };
}

export interface Unit {
  index: number;
  text: string;
  span: Span;
  form: "bullet" | "numbered" | "sentence" | "heading";
}

const ABBREVIATIONS = ["e.g.", "i.e.", "etc.", "vs.", "cf.", "approx.", "Dr.", "Mr.", "Ms.", "Mrs.", "Prof.", "et al.", "Fig.", "No.", "U.S.", "a.k.a."];
const PLACEHOLDER = "\u0000";

function protect(text: string): string {
  let result = text;
  for (const abbreviation of ABBREVIATIONS) result = result.split(abbreviation).join(abbreviation.replace(/\./g, PLACEHOLDER));
  result = result.replace(/(\d)\.(\d)/g, `$1${PLACEHOLDER}$2`);
  result = result.replace(/([A-Za-z0-9_\-])\.([A-Za-z0-9_])/g, `$1${PLACEHOLDER}$2`);
  return result;
}

// Split outside complete quoted strings only. Keep original offsets and separator captures.
function splitOutsideQuotes(text: string, separator: RegExp, capture = false): string[] {
  const quoted = [...text.matchAll(/"(?:[^"\\]|\\.)*"|“[^”]*”|`[^`]*`|‘[^’]*’|«[^»]*»/gu)];
  const parts: string[] = [];
  let cursor = 0;
  let q = 0;
  for (const m of text.matchAll(new RegExp(separator.source, separator.flags + "g"))) {
    while (q < quoted.length && quoted[q].index! + quoted[q][0].length <= m.index!) q++;
    if (q < quoted.length && quoted[q].index! <= m.index!) continue;
    parts.push(text.slice(cursor, m.index));
    if (capture) parts.push(m[0]);
    cursor = m.index! + m[0].length;
  }
  return [...parts, text.slice(cursor)];
}

function splitSentences(line: string): string[] {
  const protectedLine = protect(line);
  const parts = splitOutsideQuotes(protectedLine, /(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9`])/);
  return parts.map((part) => part.split(PLACEHOLDER).join(".")).map((part) => part.trim()).filter(Boolean);
}

export function segmentUnits(text: string, maxUnits: number): Unit[] {
  const units: Unit[] = [];
  let cursor = 0;

  // Map a sentence/fragment from a joined block back to its exact UTF-16 span in `text`.
  const locate = (fragment: string): Span => {
    const exact = text.indexOf(fragment, cursor);
    if (exact >= 0) {
      cursor = exact + fragment.length;
      return { start: exact, end: exact + fragment.length };
    }
    // Fragment may span soft-wrapped newlines in `text`: match whitespace flexibly.
    const tokens = fragment.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const flexRe = new RegExp(escaped.join("\\s+"), "g");
      flexRe.lastIndex = cursor;
      const m = flexRe.exec(text);
      if (m) {
        cursor = m.index + m[0].length;
        return { start: m.index, end: m.index + m[0].length };
      }
    }
    const fallbackStart = Math.min(cursor, text.length);
    return { start: fallbackStart, end: fallbackStart };
  };

  const pushUnit = (fragment: string, form: Unit["form"]) => {
    if (units.length >= maxUnits) throw new SegmentLimitError(maxUnits);
    units.push({ index: units.length, text: fragment, span: locate(fragment), form });
  };

  const lines = text.split("\n");
  let i = 0;
  let proseBuffer: string[] = [];

  const flushProse = () => {
    if (proseBuffer.length === 0) return;
    const joined = proseBuffer.join(" ").replace(/\s+/g, " ").trim();
    proseBuffer = [];
    if (!joined) return;
    for (const sentence of splitSentences(joined)) {
      pushUnit(sentence, "sentence");
    }
  };

  const isHeading = (line: string) => /^#{1,6}\s+/.test(line) || (/:$/.test(line) && line.split(" ").length <= 8);
  const isBullet = (line: string) => /^([-*+•]|\d+[.)]|[a-z][.)]|\(\d+\))\s+(.*)$/.exec(line);
  const isTableRow = (line: string) => /^\|.*\|$/.test(line.trim());
  const isFence = (line: string) => /^(```|~~~)/.test(line.trim());
  const isMathBlockStart = (line: string) => /^(\$\$|\\\[)/.test(line.trim());

  while (i < lines.length) {
    const line = lines[i];

    // Blank line: paragraph boundary
    if (line === "") {
      flushProse();
      i++;
      continue;
    }

    // Fenced code block: preserve as single unit
    if (isFence(line)) {
      flushProse();
      const fenceMarker = line.trim().slice(0, 3);
      const block: string[] = [line];
      i++;
      while (i < lines.length) {
        block.push(lines[i]);
        if (lines[i].trim().startsWith(fenceMarker)) {
          i++;
          break;
        }
        i++;
      }
      pushUnit(block.join("\n"), "sentence");
      continue;
    }

    // Display math block ($$...$$ or \[...\]): preserve as single unit
    if (isMathBlockStart(line)) {
      flushProse();
      const endMarker = line.trim().startsWith("$$") ? "$$" : "\\]";
      const block: string[] = [line];
      if (!line.trim().endsWith(endMarker) || line.trim() === endMarker) {
        i++;
        while (i < lines.length) {
          block.push(lines[i]);
          if (lines[i].trim().endsWith(endMarker)) {
            i++;
            break;
          }
          i++;
        }
      } else {
        i++;
      }
      pushUnit(block.join("\n"), "sentence");
      continue;
    }

    // Markdown table: group contiguous table rows
    if (isTableRow(line)) {
      flushProse();
      const table: string[] = [line];
      i++;
      while (i < lines.length && isTableRow(lines[i])) {
        table.push(lines[i]);
        i++;
      }
      pushUnit(table.join("\n"), "sentence");
      continue;
    }

    // Heading
    if (isHeading(line)) {
      flushProse();
      const heading = line.replace(/^#{1,6}\s+/, "");
      pushUnit(heading, "heading");
      i++;
      continue;
    }

    // Bullet or numbered list item (with soft-wrapped continuation lines)
    const bullet = isBullet(line);
    if (bullet) {
      flushProse();
      const form: Unit["form"] = /^\d|\(\d/.test(bullet[1]) ? "numbered" : "bullet";
      const itemLines: string[] = [bullet[2].trim()];
      i++;
      while (
        i < lines.length &&
        lines[i] !== "" &&
        !isBullet(lines[i]) &&
        !isHeading(lines[i]) &&
        !isFence(lines[i]) &&
        !isTableRow(lines[i]) &&
        !isMathBlockStart(lines[i])
      ) {
        itemLines.push(lines[i].trim());
        i++;
      }
      const body = itemLines.join(" ").replace(/\s+/g, " ").trim();
      for (const sentence of splitSentences(body)) {
        pushUnit(sentence, form);
      }
      continue;
    }

    // Regular prose line: accumulate into paragraph buffer
    proseBuffer.push(line.trim());
    i++;
  }

  flushProse();
  return units;
}

export class SegmentLimitError extends Error {
  constructor(readonly limit: number) {
    super(`query exceeds the configured limit of ${limit} segments`);
    this.name = "SegmentLimitError";
  }
}

export function splitClauses(sentence: string, isActionStart: (fragment: string) => boolean): string[] {
  const separator = /(\s*;\s*|,\s*(?:and\s+)?then\s+|\s+and\s+then\s+|,\s+and\s+also\s+|\s+and\s+also\s+|,\s+and\s+|\s+and\s+|,\s+)/i;
  const tokens = splitOutsideQuotes(sentence, separator, true);
  const clauses: string[] = [];
  let current = tokens[0] ?? "";
  for (let i = 1; i < tokens.length; i += 2) {
    const sep = tokens[i];
    const fragment = tokens[i + 1] ?? "";
    const forced = sep.includes(";") || /then/i.test(sep);
    const orderOnly = /^(first(ly)?|second(ly)?|third(ly)?|next|then|finally|lastly|also|additionally|afterwards|after that|subsequently|to begin|to start|initially|please|now)$/i.test(current.trim());
    if (fragment.trim() && !orderOnly && (forced || isActionStart(fragment))) {
      if (current.trim()) clauses.push(current.trim());
      current = (/then/i.test(sep) ? "then " : "") + fragment;
    } else {
      current += sep + fragment;
    }
  }
  if (current.trim()) clauses.push(current.trim());
  return clauses;
}
