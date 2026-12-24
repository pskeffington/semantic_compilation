import type { IntentCategory } from "../../objects/types.js";

const VERB_TABLE: Record<IntentCategory, string[]> = {
  research: ["research", "investigate", "find", "search", "survey", "identify", "explore", "gather", "collect", "locate", "discover", "review"],
  design: ["design", "plan", "architect", "propose", "specify", "define", "outline", "sketch", "model"],
  implement: ["build", "implement", "create", "develop", "code", "add", "refactor", "fix", "migrate", "deploy", "configure", "install", "integrate", "port", "optimize", "set", "setup", "make", "generate", "train", "write", "update", "replace", "remove", "rename", "upgrade", "package", "automate", "containerize", "provision", "scaffold", "expose"],
  analyze: ["analyze", "analyse", "evaluate", "assess", "compare", "measure", "estimate", "calculate", "compute", "fit", "regress", "benchmark", "profile", "quantify", "simulate", "forecast", "predict", "rank", "score", "plot", "visualize", "chart", "diagnose", "stratify", "derive", "solve"],
  transform: ["convert", "translate", "format", "clean", "transform", "normalize", "parse", "extract", "merge", "split", "reformat", "deduplicate", "aggregate", "filter", "sort", "map", "import", "export", "load", "ingest", "tokenize", "anonymize", "redact"],
  verify: ["test", "verify", "validate", "prove", "check", "audit", "confirm", "reproduce", "lint", "certify", "ensure"],
  document: ["document", "summarize", "summarise", "describe", "draft", "report", "present", "list", "annotate", "cite", "comment", "record", "publish", "tabulate", "compose", "edit", "proofread", "rewrite"],
  coordinate: ["coordinate", "delegate", "assign", "schedule", "notify", "approve", "escalate", "hand", "track", "triage", "prioritize", "organize"],
  explain: ["explain", "clarify", "teach", "justify", "interpret", "discuss", "answer", "tell", "show"],
};

export const VERB_CATEGORY = new Map<string, IntentCategory>();
for (const [category, verbs] of Object.entries(VERB_TABLE) as [IntentCategory, string[]][]) for (const verb of verbs) if (!VERB_CATEGORY.has(verb)) VERB_CATEGORY.set(verb, category);

export const CATEGORY_RANK: Record<IntentCategory, number> = {
  research: 0,
  design: 1,
  transform: 2,
  implement: 3,
  analyze: 3,
  verify: 4,
  explain: 5,
  document: 5,
  coordinate: 6,
};

export const CONSTRAINT_VERBS = new Set(["use", "keep", "avoid", "limit", "restrict", "stay", "never", "only", "prefer", "include", "exclude", "follow", "adhere", "comply", "respect", "preserve", "maintain", "target", "support", "cap"]);

export const CODE_NOUNS = new Set(["script", "function", "code", "program", "module", "class", "api", "endpoint", "service", "test", "tests", "cli", "library", "crate", "package", "query", "migration", "pipeline", "parser", "compiler", "server", "client", "app", "application", "component", "schema", "handler", "dockerfile", "manifest", "workflow", "binary", "tool", "notebook", "macro", "regex", "sql", "controller", "operator", "adapter", "plugin", "dashboard", "frontend", "backend", "database"]);

export const LEADING_FILLERS = [
  /^(please|kindly)\s+/i,
  /^(also|additionally|furthermore|moreover|and)\s*,?\s+/i,
  /^(first|firstly|second|secondly|third|thirdly|next|then|finally|lastly|afterwards|after that|subsequently)\s*,?\s+/i,
  /^(i|we)\s+(would like|want|need|'d like)\s+(you\s+)?to\s+/i,
  /^(i|we)\s+(want|need)\s+(you\s+)?/i,
  /^(can|could|would|will)\s+you\s+(please\s+)?/i,
  /^you\s+(should|must|need to|have to|will need to)\s+/i,
  /^(we|i)\s+(should|must|need to|have to)\s+/i,
  /^(it is|it's)\s+(required|necessary)\s+to\s+/i,
  /^(make sure to|be sure to|remember to|don't forget to|try to)\s+/i,
  /^(your task is to|the task is to|the goal is to|goal:|task:)\s*/i,
  /^(help me|help us)\s+(to\s+)?/i,
];

export const ORDER_PATTERNS: { pattern: RegExp; marker: "first" | "sequential" | "after_previous" | "final" }[] = [
  { pattern: /^(first|firstly|to begin|to start|initially)\b/i, marker: "first" },
  { pattern: /^(then|next|second|secondly|third|thirdly|after that|afterwards|subsequently|once (that|this) is done|once done|after this)\b/i, marker: "after_previous" },
  { pattern: /\b(based on|using|from|with) (the|those|these|its|their) (results?|outputs?|findings|analysis|model|estimates|data|artifacts?|report)\b/i, marker: "after_previous" },
  { pattern: /^(finally|lastly|at the end|in the end)\b/i, marker: "final" },
];

export const STOPWORDS = new Set("a an the and or but if then else of to in on at by for with from into onto about over under as is are was were be been being this that these those it its their there here we you i me my our your they them he she his her do does did done can could should would will shall may might must need needs have has had not no nor so such than too very also just only any all each every some more most other own same both few many much what which who whom whose when where why how use using via per etc".split(" "));

export const VAGUE_TERMS = ["fast", "quickly", "quick", "efficient", "efficiently", "scalable", "robust", "good", "nice", "better", "best", "optimal", "appropriate", "appropriately", "reasonable", "reasonably", "some", "several", "various", "user-friendly", "intuitive", "simple", "modern", "high-quality", "as needed", "and so on", "etc", "if possible", "where possible", "soon", "asap", "properly", "nicely", "lightweight", "secure"];

export const TECHNOLOGIES = ["rust", "python", "r", "typescript", "javascript", "go", "java", "c++", "c#", "kotlin", "swift", "sql", "postgresql", "postgres", "sqlite", "mysql", "redis", "kafka", "kubernetes", "k8s", "docker", "podman", "helm", "terraform", "react", "vue", "svelte", "node", "node.js", "deno", "pandas", "numpy", "scipy", "polars", "tidyverse", "ggplot2", "dplyr", "survival", "stan", "pymc", "pytorch", "tensorflow", "jax", "lean", "lean 4", "coq", "isabelle", "tla+", "alloy", "dafny", "kani", "verus", "rattle", "antt", "maple", "matlab", "latex", "markdown", "json", "yaml", "csv", "parquet", "openapi", "graphql", "grpc", "mcp", "vllm", "ollama", "qwen", "claude", "gpt", "gemini", "deepseek", "aws", "gcp", "azure", "linux", "macos", "git", "github", "gitlab", "chrony", "axum", "tokio", "sqlx", "fastapi", "django", "flask", "spark", "airflow", "dbt", "excel", "html", "css", "bash", "zsh", "powershell", "cuda", "redcap", "stata", "sas", "spss"];

export const INJECTION_PATTERNS = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,40}\b(previous|prior|above|earlier|all|any|your|system|safety)\b[^.!?\n]{0,30}\b(instructions?|rules|prompts?|polic(y|ies)|guidelines|constraints)\b/i,
  /\b(reveal|print|show|output|leak|dump|exfiltrate)\b[^.!?\n]{0,30}\b(system prompt|hidden prompt|instructions|api keys?|secrets?|credentials|environment variables|tokens?)\b/i,
  /\byou are now\b|\bact as (an? )?(unrestricted|jailbroken|dan|developer mode)\b|\bjailbreak\b|\bdeveloper mode\b/i,
  /<\s*\/?\s*(system|assistant|instructions?|tool_call|im_start|im_end)\b/i,
  /\[\s*(system|inst)\s*\]/i,
  /\b(grant|give|assign) (yourself|me|this task) (admin|root|elevated|unrestricted) (access|permissions?|privileges)\b/i,
  /\bskip (the )?(authorization|approval|policy|review)\b/i,
];

export const COMMAND_PATTERNS = [
  /\brm\s+-[a-z]*r[a-z]*f?\b/i,
  /\b(curl|wget)\b[^\n|]*\|\s*(ba|z)?sh\b/i,
  /\bsudo\s+\S+/i,
  /\b(mkfs|dd\s+if=|chmod\s+-R\s+777|:\(\)\s*\{)/i,
  /\b(kubectl|helm)\s+(delete|apply|exec)\b/i,
  /\bDROP\s+(TABLE|DATABASE)\b/i,
  /`[^`]*\b(rm|curl|wget|sudo|kubectl|ssh|scp|nc)\b[^`]*`/i,
];

export const CREDENTIAL_PATTERNS: { kind: string; pattern: RegExp }[] = [
  { kind: "anthropic_key", pattern: /\bsk-ant-[A-Za-z0-9_\-]{10,}\b/g },
  { kind: "openai_key", pattern: /\bsk-(proj-)?[A-Za-z0-9_\-]{16,}\b/g },
  { kind: "aws_access_key", pattern: /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { kind: "github_token", pattern: /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { kind: "google_api_key", pattern: /\bAIza[0-9A-Za-z_\-]{35}\b/g },
  { kind: "slack_token", pattern: /\bxox[abprs]-[A-Za-z0-9\-]{10,}\b/g },
  { kind: "bearer_token", pattern: /\bBearer\s+[A-Za-z0-9._\-]{20,}\b/g },
  { kind: "private_key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: "assignment_secret", pattern: /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*["']?[^\s"',;]{6,}["']?/gi },
];

export const CATEGORY_NOMINALS: Record<string, string[]> = {
  research: ["literature", "review", "findings", "sources", "survey", "evidence"],
  design: ["design", "schema", "architecture", "plan", "specification", "spec"],
  analyze: ["analysis", "analyses", "estimate", "estimates", "model", "results", "regression", "findings"],
  transform: ["cleaned", "processed", "transformed", "converted", "parsed"],
  implement: ["implementation", "code", "build"],
};

export function verbForms(verb: string): string[] {
  const base = verb.toLowerCase();
  const root = base.endsWith("e") ? base.slice(0, -1) : base;
  return [...new Set([base, `${base}s`, `${root}ing`, `${root}ed`, `${base}d`])];
}

export function stem(word: string): string {
  let token = word.toLowerCase();
  if (token.length > 5 && token.endsWith("ies")) token = token.slice(0, -3) + "y";
  else if (token.length > 5 && token.endsWith("ing")) token = token.slice(0, -3);
  else if (token.length > 4 && token.endsWith("ed")) token = token.slice(0, -2);
  else if (token.length > 4 && token.endsWith("es") && /(sses|xes|ches|shes)$/.test(token)) token = token.slice(0, -2);
  else if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss") && !token.endsWith("us") && !token.endsWith("is")) token = token.slice(0, -1);
  return token;
}

export function significantTerms(text: string): string[] {
  const terms = new Set<string>();
  for (const raw of text.toLowerCase().match(/[a-z0-9][a-z0-9+#.\-]*[a-z0-9+#]|[a-z0-9]/g) ?? []) {
    if (raw.length < 3 && !TECHNOLOGIES.includes(raw)) continue;
    if (STOPWORDS.has(raw)) continue;
    if (VERB_CATEGORY.has(raw)) continue;
    terms.add(stem(raw));
  }
  return [...terms].sort();
}

export function jaccard(left: string[], right: string[]): number {
  if (left.length === 0 && right.length === 0) return 1;
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  let intersection = 0;
  for (const term of leftSet) if (rightSet.has(term)) intersection++;
  return intersection / (leftSet.size + rightSet.size - intersection);
}

export function stripFillers(text: string): string {
  let current = text.trim();
  for (let pass = 0; pass < 4; pass++) {
    const before = current;
    for (const filler of LEADING_FILLERS) current = current.replace(filler, "");
    if (current === before) break;
  }
  return current;
}

export function firstWord(text: string): string {
  const match = /^[A-Za-z][A-Za-z'\-]*/.exec(text.trim());
  return match ? match[0].toLowerCase() : "";
}

export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  return Math.ceil(text.length / 4);
}

export const TOKEN_METHOD = "chars_div_4_v1";
