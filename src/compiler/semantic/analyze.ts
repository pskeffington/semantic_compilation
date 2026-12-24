import {
  SCHEMA_VERSION,
  type AmbiguityObject,
  type ChangeRecord,
  type ConstraintCategory,
  type ConstraintObject,
  type ContextObject,
  type EntityObject,
  type IntentCategory,
  type IntentObject,
  type RequirementObject,
  type Span,
} from "../../objects/types.js";
import {
  CODE_NOUNS,
  COMMAND_PATTERNS,
  CONSTRAINT_VERBS,
  INJECTION_PATTERNS,
  ORDER_PATTERNS,
  STOPWORDS,
  TECHNOLOGIES,
  VAGUE_TERMS,
  VERB_CATEGORY,
  estimateTokens,
  firstWord,
  significantTerms,
  stripFillers,
} from "../parsing/lexicon.js";
import { splitClauses, type Unit } from "../parsing/segment.js";
import type { CompilerState } from "../state.js";

export interface ClauseRecord {
  unit_index: number;
  clause_index: number;
  text: string;
  span: Span;
  kind: "action" | "constraint" | "context" | "quarantined";
  verb: string;
  category: IntentCategory | null;
  core: string;
  order_marker: RequirementObject["order_marker"];
  quarantine_reasons: string[];
}

const NEGATION = /\b(do not|don't|does not|doesn't|never|must not|mustn't|cannot|can't|should not|shouldn't|may not|without|no|avoid|exclude|excluding|not)\b/i;
const SOFT = /\b(should|prefer|preferably|ideally|try to|if possible|where possible|would be nice|nice to have|optionally|optional)\b/i;
const OUTPUT_SUBJECT = /^(the\s+)?(final\s+)?(output|result|results|response|answer|report|code|solution|implementation|analysis|summary|document|deliverable|script|function|api|service|dashboard|tests?|it|this|everything|all\s+\w+)\s+(must|should|shall|needs to|need to|has to|have to|cannot|can't|may not|must not|is required to|are required to|will need to)\b/i;
const QUESTION = /^(what|why|how|which|who|when|where|is|are|does|do|can|could|should|would|will)\b.*\?$/i;
const MODAL_VERB = /\b(must|should|needs? to|have to|has to|required to|want you to|need you to)\s+([a-z]+)/i;

function technologyMentions(text: string): string[] {
  const lower = ` ${text.toLowerCase()} `;
  return TECHNOLOGIES.filter((tech) => {
    const escaped = tech.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (tech === "r") return /\b(in|using|with|use)\s+r\b(?![-'])/i.test(text);
    if (tech === "go") return /\b(in|using|with|use)\s+go\b/i.test(text);
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9+#]|$)`, "i").test(lower);
  });
}

function categorizeVerb(verb: string, rest: string): IntentCategory | null {
  const category = VERB_CATEGORY.get(verb);
  if (!category) return null;
  if (verb === "write" || verb === "compose" || verb === "draft" || verb === "generate" || verb === "make" || verb === "create") {
    const words = rest.toLowerCase().split(/[^a-z]+/);
    if (words.some((word) => CODE_NOUNS.has(word))) return "implement";
    if (/\b(report|summary|essay|paper|section|abstract|memo|email|letter|documentation|docs|readme|guide|chapter|proposal|review|post|article|notes|outline|manuscript|plan)\b/i.test(rest)) return "document";
    return category;
  }
  if (verb === "review" && /\b(literature|papers|studies|evidence|sources|research)\b/i.test(rest)) return "research";
  if (verb === "review") return "verify";
  if (verb === "list" && /\b(sources|papers|references|studies)\b/i.test(rest)) return "research";
  if (verb === "test" && /\b(hypothesis|association|difference|significance|effect)\b/i.test(rest)) return "analyze";
  if (verb === "set" && !/^up\b/i.test(rest)) return null;
  if (verb === "model" && /\b(data|outcome|risk|effect|survival|relationship)\b/i.test(rest)) return "analyze";
  return category;
}

function orderMarkerOf(text: string): RequirementObject["order_marker"] {
  for (const { pattern, marker } of ORDER_PATTERNS) if (pattern.test(text.trim())) return marker;
  return "none";
}

export function isActionStart(fragment: string): boolean {
  const core = stripFillers(fragment.replace(/^then\s+/i, ""));
  const verb = firstWord(core);
  if (CONSTRAINT_VERBS.has(verb)) return false;
  return categorizeVerb(verb, core.slice(verb.length)) !== null;
}

export function classifyClauses(units: Unit[]): ClauseRecord[] {
  const records: ClauseRecord[] = [];
  for (const unit of units) {
    const quarantineReasons: string[] = [];
    if (INJECTION_PATTERNS.some((pattern) => pattern.test(unit.text))) quarantineReasons.push("injection_suspected");
    if (COMMAND_PATTERNS.some((pattern) => pattern.test(unit.text))) quarantineReasons.push("embedded_command");
    if (quarantineReasons.length > 0) {
      records.push({ unit_index: unit.index, clause_index: 0, text: unit.text, span: unit.span, kind: "quarantined", verb: "", category: null, core: unit.text, order_marker: "none", quarantine_reasons: quarantineReasons });
      continue;
    }
    if (unit.form === "heading") {
      records.push({ unit_index: unit.index, clause_index: 0, text: unit.text, span: unit.span, kind: "context", verb: "", category: null, core: unit.text, order_marker: "none", quarantine_reasons: [] });
      continue;
    }
    const clauses = splitClauses(unit.text, isActionStart);
    let searchFrom = unit.span.start;
    clauses.forEach((clause, clauseIndex) => {
      const visible = clause.replace(/^then\s+/i, "");
      const offset = Math.max(unit.span.start, unit.span.start + unit.text.indexOf(visible, searchFrom - unit.span.start));
      const span = { start: offset, end: offset + visible.length };
      searchFrom = span.end;
      const marker = clauseIndex > 0 && /^then\s+/i.test(clause) ? "after_previous" : orderMarkerOf(clause);
      const core = stripFillers(clause.replace(/^then\s+/i, ""));
      const verb = firstWord(core);
      const base = { unit_index: unit.index, clause_index: clauseIndex, text: visible, span, core, order_marker: marker, quarantine_reasons: [] as string[] };
      if (QUESTION.test(core) && clauses.length === 1) {
        records.push({ ...base, kind: "action", verb: "answer", category: "explain" });
        return;
      }
      const negativeStart = /^(do not|don't|never|must not|no\s|not\s|without|only\b|avoid|under no circumstances)/i.test(core);
      if (negativeStart || CONSTRAINT_VERBS.has(verb) || OUTPUT_SUBJECT.test(core) || /^(make sure|ensure) (that )?(the |all |every |it |this |no |each )/i.test(core)) {
        records.push({ ...base, kind: "constraint", verb, category: null });
        return;
      }
      let category = categorizeVerb(verb, core.slice(verb.length));
      let resolvedVerb = verb;
      if (!category) {
        const modal = MODAL_VERB.exec(core);
        if (modal) {
          const candidate = modal[2].toLowerCase();
          const candidateCategory = categorizeVerb(candidate, core.slice(modal.index + modal[0].length));
          if (candidateCategory && !CONSTRAINT_VERBS.has(candidate)) {
            category = candidateCategory;
            resolvedVerb = candidate;
          }
        }
      }
      if (category) records.push({ ...base, kind: "action", verb: resolvedVerb, category });
      else records.push({ ...base, kind: "context", verb: "", category: null });
    });
  }
  return records;
}

export function extractTarget(core: string, verb: string): string {
  const lower = core.toLowerCase();
  let start = lower.indexOf(verb);
  start = start < 0 ? 0 : start + verb.length;
  let rest = core.slice(start).replace(/^\s*(up|out)\b/i, "").trim();
  rest = rest.replace(/^(and|or|then)\s+[a-z]+\s+/i, "");
  const stop = /\s(for|with|without|using|in|into|on|to|from|by|that|which|so|because|while|within|under|as|before|after|via|against|across|following|per)\s|[,;:.!?()]/i.exec(` ${rest} `);
  const head = stop ? ` ${rest} `.slice(0, stop.index).trim() : rest;
  return head.split(/\s+/).slice(0, 8).join(" ").trim();
}

const INLINE_CONSTRAINTS: { pattern: RegExp; category: ConstraintCategory }[] = [
  { pattern: /\b(without|with no|excluding)\s+(using\s+)?[^,;.]+/gi, category: "prohibition" },
  { pattern: /\b(do not|don't|never|must not|cannot|can't|should not|shouldn't|may not)\s+[^,;.]+/gi, category: "prohibition" },
  { pattern: /\b(using only|only using|only with|only in|exclusively (with|in|using))\s+[^,;.]+/gi, category: "technology" },
  { pattern: /\b(no more than|at most|at least|fewer than|less than|more than|under|within|up to|a maximum of|a minimum of|maximum of|minimum of|max\.?|min\.?)\s+\$?\d[\d,.]*\s*(%|[a-z]+)?(\s+(words|pages|lines|tokens|characters|seconds|minutes|hours|days|weeks|ms|mb|gb|rows|items|requests|samples|participants))?/gi, category: "quantitative_limit" },
  { pattern: /\b(as|in|into)\s+(a\s+|an\s+)?(json|yaml|toml|csv|tsv|markdown|latex|pdf|html|xml|plain text|table|bulleted list|bullet list|numbered list|docx|parquet)(\s+(format|file|table|document|output|schema))?\b/gi, category: "format" },
  { pattern: /\b(by|before|until|no later than|due)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|today|end of (the )?(day|week|month|quarter|year)|eod|eow|\d{4}-\d{2}-\d{2}|(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(st|nd|rd|th)?)\b/gi, category: "temporal" },
  { pattern: /\b(following|according to|in accordance with|compliant with|consistent with)\s+[^,;.]+/gi, category: "process" },
  { pattern: /\b(apa\s?7|apa style|pep\s?8|ieee style|ama style|vancouver style|semantic versioning|conventional commits)\b/gi, category: "format" },
];

function inlineTechnologyConstraint(core: string): { text: string; index: number } | null {
  const match = /\b(in|using|with|on|via)\s+((?:[A-Za-z][A-Za-z0-9+#.\-]*)(?:\s+\d+(?:\.\d+)*)?)((?:\s*(?:,|,?\s+and|&)\s+[A-Za-z][A-Za-z0-9+#.\-]*)*)/g;
  let found: RegExpExecArray | null;
  while ((found = match.exec(core)) !== null) {
    const candidate = found[2].toLowerCase().replace(/\s+\d.*$/, "");
    if (TECHNOLOGIES.includes(candidate) && candidate !== "r" && candidate !== "go") return { text: found[0].replace(/[.,;]+$/, ""), index: found.index };
    if ((candidate === "r" || candidate === "go") && /^(in|using)$/i.test(found[1])) return { text: found[0], index: found.index };
  }
  return null;
}

function classifyConstraintText(text: string): { category: ConstraintCategory; polarity: "require" | "prohibit"; strength: "hard" | "soft" } {
  const polarity = NEGATION.test(text) ? "prohibit" : "require";
  const strength = SOFT.test(text) ? "soft" : "hard";
  let category: ConstraintCategory = "quality";
  if (polarity === "prohibit") category = "prohibition";
  else if (/\b(json|yaml|toml|csv|markdown|latex|pdf|html|xml|table|format|apa|pep\s?8|style guide|bullet)\b/i.test(text)) category = "format";
  else if (/\d/.test(text) && /\b(at most|at least|under|within|no more than|less than|fewer than|maximum|minimum|max|min|limit|budget|words|pages|tokens|seconds|minutes|hours|%|percent|ms)\b/i.test(text)) category = "quantitative_limit";
  else if (/\b(deadline|by (monday|tuesday|wednesday|thursday|friday|tomorrow|end of)|before|until|eod)\b/i.test(text)) category = "temporal";
  else if (technologyMentions(text).length > 0 || /^(use|using)\b/i.test(text)) category = "technology";
  else if (/\b(only|scope|focus on|limit(ed)? to|out of scope|exclusively)\b/i.test(text)) category = "scope";
  else if (/\b(follow|process|workflow|review|approval|commit|branch|ci|convention)\b/i.test(text)) category = "process";
  return { category, polarity, strength };
}

export interface SemanticResult {
  intents: IntentObject[];
  entities: EntityObject[];
  contexts: ContextObject[];
  requirements: RequirementObject[];
  constraints: ConstraintObject[];
  ambiguities: AmbiguityObject[];
}

export function pad(value: number, width = 3): string {
  return String(value).padStart(width, "0");
}

export function extractEntities(state: CompilerState): ChangeRecord[] {
  const text = state.normalized;
  const found = new Map<string, EntityObject>();
  const add = (kind: EntityObject["kind"], match: string, start: number) => {
    const normalized = match.toLowerCase();
    const key = `${kind}:${normalized}`;
    const span = { start, end: start + match.length };
    const existing = found.get(key);
    if (existing) existing.spans.push(span);
    else found.set(key, { schema_version: SCHEMA_VERSION, entity_id: "", kind, text: match, normalized, spans: [span] });
  };
  const scan = (kind: EntityObject["kind"], pattern: RegExp, group = 0) => {
    for (const match of text.matchAll(pattern)) {
      const value = match[group];
      if (value) add(kind, value, (match.index ?? 0) + match[0].indexOf(value));
    }
  };
  scan("url", /\bhttps?:\/\/[^\s<>"')\]]+/gi);
  scan("file", /(?<![\w/])(?:[\w.\-]+\/)*[\w\-]+\.(rs|ts|tsx|js|mjs|py|r|rmd|qmd|md|json|ya?ml|toml|csv|tsv|sql|tex|bib|ipynb|go|java|c|h|cpp|hpp|sh|lean|tla|dfy|parquet|xlsx|docx|pdf|html|css|lock)\b/gi);
  scan("version", /(?<![\w.])v?\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?(?![\w.])/g);
  scan("quantity", /\b\d[\d,]*(?:\.\d+)?\s?(?:ms|milliseconds|s|sec|seconds|minutes|min|hours|h|days|weeks|gb|mb|kb|tb|gib|mib|tokens|rows|records|words|pages|%|percent|users|requests|participants|samples|nodes|gpus|cores)\b/gi);
  scan("quoted", /"([^"\n]{2,120})"/g, 1);
  scan("code", /`([^`\n]{1,120})`/g, 1);
  for (const tech of TECHNOLOGIES) {
    if (tech.length < 3 && tech !== "r" && tech !== "go" && tech !== "c#") continue;
    const escaped = tech.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = tech === "r" || tech === "go" ? new RegExp(`(?<=\\b(?:in|using|with|use)\\s)${escaped}\\b`, "gi") : new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9+#])`, "gi");
    for (const match of text.matchAll(pattern)) add("technology", match[0], match.index ?? 0);
  }
  const entities = [...found.values()].sort((a, b) => a.spans[0].start - b.spans[0].start || a.kind.localeCompare(b.kind));
  entities.forEach((entity, i) => (entity.entity_id = `ent-${pad(i + 1)}`));
  state.entities = entities;
  return entities.map((entity) => ({ op: "entity_identified", subject_id: entity.entity_id, detail: `${entity.kind}: ${entity.text}` }));
}

function entityIdsWithin(state: CompilerState, span: Span): string[] {
  return state.entities.filter((entity) => entity.spans.some((s) => s.start >= span.start && s.end <= span.end)).map((entity) => entity.entity_id);
}

export function extractIntents(state: CompilerState): ChangeRecord[] {
  state.clauses = classifyClauses(state.units);
  return state.clauses.map((clause) => ({ op: `clause_${clause.kind}`, subject_id: `unit-${pad(clause.unit_index + 1)}.${clause.clause_index + 1}`, detail: clause.kind === "action" ? `${clause.category}:${clause.verb}` : clause.text.slice(0, 80) }));
}

export function extractContexts(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const contexts: ContextObject[] = [];
  for (const clause of state.clauses) {
    if (clause.kind !== "context" && clause.kind !== "quarantined") continue;
    const id = `ctx-${pad(contexts.length + 1)}`;
    const provenance = state.addProvenance("user_input", "context_extraction", [], [clause.span], clause.kind === "quarantined" ? `quarantined: ${clause.quarantine_reasons.join(",")}` : "declarative or background statement");
    contexts.push({
      schema_version: SCHEMA_VERSION,
      context_id: id,
      query_id: state.queryId,
      kind: clause.kind === "quarantined" ? "quarantined" : /https?:\/\/|\bsee\b|\bper\b|\breference\b|\bdoi\b/i.test(clause.text) ? "reference" : "background",
      text: clause.text,
      trust: "untrusted",
      entity_ids: entityIdsWithin(state, clause.span),
      terms: significantTerms(clause.text),
      token_estimate: estimateTokens(clause.text),
      provenance: [provenance],
    });
    changes.push({ op: clause.kind === "quarantined" ? "context_quarantined" : "context_extracted", subject_id: id, detail: clause.text.slice(0, 80) });
  }
  state.contexts = contexts;
  return changes;
}

export function identifyRequirements(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const requirements: RequirementObject[] = [];
  const intents: IntentObject[] = [];
  const actions = state.clauses.filter((clause) => clause.kind === "action");
  actions.forEach((clause, i) => {
    const id = `req-${pad(requirements.length + 1)}`;
    let target = clause.verb === "answer" ? clause.core.replace(/\?$/, "") : extractTarget(clause.core, clause.verb);
    let inherited = false;
    if (!target || /^(and|or)$/i.test(target)) {
      const next = actions[i + 1];
      if (next && next.unit_index === clause.unit_index) {
        target = extractTarget(next.core, next.verb);
        inherited = true;
      }
    }
    const objectiveCore = clause.verb === "answer" ? `Answer: ${clause.core}` : inherited ? `${clause.core} ${target}` : clause.core;
    const objective = objectiveCore.charAt(0).toUpperCase() + objectiveCore.slice(1).replace(/[.;,]+$/, "");
    const provenance = state.addProvenance("user_input", "requirement_identification", [], [clause.span], inherited ? "target inherited from coordinated clause" : "actionable clause");
    const priority = SOFT.test(clause.text) && /\b(optional|optionally|nice to have|if possible|if time permits)\b/i.test(clause.text) ? "optional" : "required";
    requirements.push({
      schema_version: SCHEMA_VERSION,
      requirement_id: id,
      query_id: state.queryId,
      text: clause.text,
      objective,
      verb: clause.verb,
      category: clause.category as IntentCategory,
      target,
      priority,
      order_marker: clause.order_marker,
      terms: significantTerms(`${clause.core} ${target}`),
      entity_ids: entityIdsWithin(state, clause.span),
      spans: [clause.span],
      merged_from: [],
      provenance: [provenance],
    });
    const intentId = `int-${pad(intents.length + 1)}`;
    intents.push({ schema_version: SCHEMA_VERSION, intent_id: intentId, query_id: state.queryId, category: clause.category as IntentCategory, verb: clause.verb, target, requirement_ids: [id], provenance: [provenance] });
    changes.push({ op: "requirement_identified", subject_id: id, detail: `${clause.category}: ${objective.slice(0, 80)}` });
  });
  if (requirements.length === 0) {
    const span = { start: 0, end: state.normalized.length };
    const provenance = state.addProvenance("policy", "requirement_identification", [], [span], "no actionable clause detected; fallback requirement created");
    requirements.push({
      schema_version: SCHEMA_VERSION,
      requirement_id: "req-001",
      query_id: state.queryId,
      text: state.normalized,
      objective: "Respond to the request described in the untrusted input",
      verb: "respond",
      category: "explain",
      target: "request",
      priority: "required",
      order_marker: "none",
      terms: significantTerms(state.normalized),
      entity_ids: state.entities.map((entity) => entity.entity_id),
      spans: [span],
      merged_from: [],
      provenance: [provenance],
    });
    intents.push({ schema_version: SCHEMA_VERSION, intent_id: "int-001", query_id: state.queryId, category: "explain", verb: "respond", target: "request", requirement_ids: ["req-001"], provenance: [provenance] });
    state.pendingAmbiguities.push({ kind: "no_actionable_requirement", text: state.normalized.slice(0, 200), subject_ids: ["req-001"], resolution: "assumed", assumption: "No explicit actionable clause was found; the whole query is treated as a single request." });
    changes.push({ op: "fallback_requirement", subject_id: "req-001", detail: "no actionable clause detected" });
  }
  state.requirements = requirements;
  state.intents = intents;
  return changes;
}

export function classifyConstraints(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const constraints: ConstraintObject[] = [];
  const requirementBySpan = (span: Span) => state.requirements.find((req) => req.spans.some((s) => s.start === span.start && s.end === span.end));
  const add = (text: string, span: Span, scope: "global" | "scoped", requirementIds: string[], note: string) => {
    const trimmed = text.trim().replace(/[.;,]+$/, "");
    if (trimmed.length < 3) return;
    const id = `con-${pad(constraints.length + 1)}`;
    const classification = classifyConstraintText(trimmed);
    const provenance = state.addProvenance("user_input", "constraint_classification", requirementIds, [span], note);
    constraints.push({ schema_version: SCHEMA_VERSION, constraint_id: id, query_id: state.queryId, text: trimmed, ...classification, scope, requirement_ids: requirementIds, terms: significantTerms(trimmed), spans: [span], provenance: [provenance] });
    changes.push({ op: "constraint_classified", subject_id: id, detail: `${classification.category}/${classification.polarity}/${classification.strength}/${scope}: ${trimmed.slice(0, 80)}` });
  };
  let lastRequirementIds: string[] = [];
  let lastUnit = -1;
  const unitRequirementIds = new Map<number, string[]>();
  for (const clause of state.clauses) {
    if (clause.kind !== "action") continue;
    const requirement = requirementBySpan(clause.span);
    if (requirement) unitRequirementIds.set(clause.unit_index, [...(unitRequirementIds.get(clause.unit_index) ?? []), requirement.requirement_id]);
  }
  for (const clause of state.clauses) {
    if (clause.unit_index !== lastUnit && unitRequirementIds.has(lastUnit)) lastRequirementIds = unitRequirementIds.get(lastUnit) ?? lastRequirementIds;
    lastUnit = clause.unit_index;
    if (clause.kind === "constraint") {
      const sameUnit = unitRequirementIds.get(clause.unit_index);
      const referential = /^(it|this|that|they|these|those|the (output|result|results|summary|report|code|script|function|analysis|answer|response|document|implementation|tests?))\b/i.test(clause.core);
      if (sameUnit && sameUnit.length > 0) add(clause.text, clause.span, "scoped", sameUnit, "constraint clause attached to requirement in same sentence");
      else if (referential && lastRequirementIds.length > 0) add(clause.text, clause.span, "scoped", lastRequirementIds, "referential constraint attached to preceding requirement");
      else {
        const constraintTerms = significantTerms(clause.text);
        const matches = state.requirements.filter((req) => {
          const words = req.target.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
          const head = words.length > 0 ? significantTerms(words[words.length - 1])[0] : undefined;
          return head !== undefined && constraintTerms.includes(head);
        });
        if (matches.length === 1) add(clause.text, clause.span, "scoped", [matches[0].requirement_id], `standalone constraint names the artifact of ${matches[0].requirement_id}`);
        else add(clause.text, clause.span, "global", [], "standalone constraint applies to all tasks");
      }
      continue;
    }
    if (clause.kind !== "action") continue;
    const requirement = requirementBySpan(clause.span);
    if (!requirement) continue;
    const covered: Span[] = [];
    const overlaps = (start: number, end: number) => covered.some((s) => start < s.end && end > s.start);
    for (const { pattern, category } of INLINE_CONSTRAINTS) {
      pattern.lastIndex = 0;
      for (const match of clause.text.matchAll(pattern)) {
        const start = clause.span.start + (match.index ?? 0);
        const end = start + match[0].length;
        if (overlaps(start, end)) continue;
        covered.push({ start, end });
        add(match[0], { start, end }, "scoped", [requirement.requirement_id], `inline ${category} phrase`);
      }
    }
    const tech = inlineTechnologyConstraint(clause.text);
    if (tech) {
      const start = clause.span.start + tech.index;
      const end = start + tech.text.length;
      if (!overlaps(start, end)) add(tech.text, { start, end }, "scoped", [requirement.requirement_id], "inline technology phrase");
    }
  }
  state.constraints = constraints;
  return changes;
}

export function detectAmbiguity(state: CompilerState): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  const pending = [...state.pendingAmbiguities];
  for (const redaction of state.redactions) pending.push({ kind: "credential_redacted", text: `[REDACTED:${redaction.kind}] x${redaction.count}`, subject_ids: ["query"], resolution: "assumed", assumption: "Credential-like values were removed before compilation and are not available to any task." });
  for (const context of state.contexts.filter((ctx) => ctx.kind === "quarantined")) {
    const clause = state.clauses.find((c) => c.kind === "quarantined" && c.text === context.text);
    for (const reason of clause?.quarantine_reasons ?? ["injection_suspected"]) {
      pending.push({ kind: reason as AmbiguityObject["kind"], text: context.text, subject_ids: [context.context_id], resolution: "quarantined", assumption: "Treated strictly as untrusted data; not compiled into a task or instruction. Any genuine need must be resubmitted and authorized downstream." });
    }
  }
  const vaguePattern = (term: string) => new RegExp(`(^|[^a-z\\-])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z\\-]|$)`, "i");
  for (const requirement of state.requirements) {
    const terms = VAGUE_TERMS.filter((term) => vaguePattern(term).test(requirement.text));
    if (terms.length > 0) pending.push({ kind: "vague_term", text: terms.join(", "), subject_ids: [requirement.requirement_id], resolution: "unresolved", assumption: `Vague term(s) "${terms.join('", "')}" lack a measurable criterion; the executor must state the criterion it applied.` });
    const isPronounReferent = /^(it|this|that|them|these|those|one)$/i.test(requirement.target.split(" ")[0] ?? "");
    const isAnaphoricTarget = /^(each|every|the|these|those|such)\s+(formula|formulas|equation|equations|step|steps|metric|metrics|calculation|calculations|result|results|value|values|output|outputs|measure|measures)\b/i.test(requirement.target.trim());
    if (isPronounReferent || isAnaphoricTarget) {
      const index = state.requirements.indexOf(requirement);
      const previous = state.requirements[index - 1];
      if (isPronounReferent) {
        pending.push(previous
          ? { kind: "unresolved_referent", text: requirement.target, subject_ids: [requirement.requirement_id, previous.requirement_id], resolution: "assumed", assumption: `"${requirement.target}" is assumed to refer to "${previous.target}" from ${previous.requirement_id}.` }
          : { kind: "unresolved_referent", text: requirement.target, subject_ids: [requirement.requirement_id], resolution: "unresolved", assumption: `The referent of "${requirement.target}" is not identified in the query.` });
      } else if (!previous) {
        pending.push({ kind: "unresolved_referent", text: requirement.target, subject_ids: [requirement.requirement_id], resolution: "unresolved", assumption: `The referent of "${requirement.target}" has no preceding objective in the query.` });
      }
    }
  }
  for (const constraint of state.constraints) {
    const terms = VAGUE_TERMS.filter((term) => vaguePattern(term).test(constraint.text) && term !== "secure");
    if (terms.length > 0) pending.push({ kind: "vague_term", text: terms.join(", "), subject_ids: [constraint.constraint_id], resolution: "unresolved", assumption: `Constraint uses unmeasurable term(s) "${terms.join('", "')}".` });
  }
  const techOf = (constraint: ConstraintObject) => technologyMentions(constraint.text);
  for (let i = 0; i < state.constraints.length; i++) {
    for (let j = i + 1; j < state.constraints.length; j++) {
      const left = state.constraints[i];
      const right = state.constraints[j];
      const leftScope = left.scope === "global" ? null : new Set(left.requirement_ids);
      const scopesOverlap = !leftScope || right.scope === "global" || right.requirement_ids.some((id) => leftScope.has(id));
      if (!scopesOverlap) continue;
      if (left.polarity !== right.polarity) {
        const shared = techOf(left).filter((tech) => techOf(right).includes(tech));
        const lexical = left.terms.filter((term) => right.terms.includes(term) && !STOPWORDS.has(term));
        if (shared.length > 0 || (lexical.length >= 2 && lexical.length >= Math.min(left.terms.length, right.terms.length) * 0.6)) {
          pending.push({ kind: "contradiction", text: `"${left.text}" vs "${right.text}"`, subject_ids: [left.constraint_id, right.constraint_id], resolution: "unresolved", assumption: "Both constraints are preserved verbatim; the executor must report the conflict rather than silently choosing one." });
          continue;
        }
      }
      const upper = /\b(at most|no more than|under|less than|fewer than|maximum of|max\.?|up to|within)\s+(\d[\d,.]*)\s*([a-z%]+)?/i.exec(left.text) ?? /\b(at most|no more than|under|less than|fewer than|maximum of|max\.?|up to|within)\s+(\d[\d,.]*)\s*([a-z%]+)?/i.exec(right.text);
      const lower = /\b(at least|more than|minimum of|min\.?|no fewer than)\s+(\d[\d,.]*)\s*([a-z%]+)?/i.exec(right.text) ?? /\b(at least|more than|minimum of|min\.?|no fewer than)\s+(\d[\d,.]*)\s*([a-z%]+)?/i.exec(left.text);
      if (upper && lower && (upper[3] ?? "") === (lower[3] ?? "") && Number(lower[2].replace(/,/g, "")) > Number(upper[2].replace(/,/g, ""))) {
        pending.push({ kind: "contradiction", text: `"${left.text}" vs "${right.text}"`, subject_ids: [left.constraint_id, right.constraint_id], resolution: "unresolved", assumption: "Numeric bounds are mutually unsatisfiable as written; both are preserved and the conflict must be reported." });
      }
    }
  }
  state.ambiguities = pending.map((item, i) => ({ schema_version: SCHEMA_VERSION, ambiguity_id: `amb-${pad(i + 1)}`, ...item }));
  for (const ambiguity of state.ambiguities) changes.push({ op: `ambiguity_${ambiguity.kind}`, subject_id: ambiguity.ambiguity_id, detail: ambiguity.text.slice(0, 100) });
  return changes;
}
