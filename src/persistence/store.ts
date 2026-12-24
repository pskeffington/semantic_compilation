import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS_DIR } from "../config/paths.js";

export interface QueryRecord {
  query_id: string;
  raw_sha256: string;
  query_text: string | null;
  char_count: number;
  metadata: Record<string, string>;
  created_at: string;
  expires_at: string;
}

export interface CompilationRecord {
  compilation_id: string;
  query_id: string;
  sequence: number;
  status: "sealed" | "invalid";
  optimization_profile: string;
  model_profile: string;
  semantic_provider: string;
  overrides: unknown[];
  package_id: string;
  package_sha256: string;
  package_json: string;
  created_at: string;
}

export type CompilationSummary = Omit<CompilationRecord, "package_json" | "overrides">;

type Row = Record<string, unknown>;

export class RevisionConflict extends Error {}

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string, private readonly retentionDays: number) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
    const applied = new Set((this.db.prepare("SELECT version FROM schema_migrations").all() as Row[]).map((row) => String(row.version)));
    for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql")).sort()) {
      if (applied.has(file)) continue;
      this.db.exec("BEGIN");
      try {
        this.db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
        this.db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(file, new Date().toISOString());
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    }
  }

  migrations(): string[] {
    return (this.db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as Row[]).map((row) => String(row.version));
  }

  ping(): boolean {
    return (this.db.prepare("SELECT 1 AS ok").get() as Row).ok === 1;
  }

  createQuery(queryId: string, rawSha256: string, text: string | null, charCount: number, metadata: Record<string, string>): { record: QueryRecord; created: boolean } {
    const existing = this.getQuery(queryId);
    if (existing) return { record: existing, created: false };
    const now = new Date();
    const expires = new Date(now.getTime() + this.retentionDays * 86_400_000);
    this.db.prepare("INSERT INTO queries (query_id, raw_sha256, query_text, char_count, metadata_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(queryId, rawSha256, text, charCount, JSON.stringify(metadata), now.toISOString(), expires.toISOString());
    this.audit(queryId, "query_created", { char_count: charCount });
    return { record: this.getQuery(queryId)!, created: true };
  }

  getQuery(queryId: string): QueryRecord | null {
    const row = this.db.prepare("SELECT * FROM queries WHERE query_id = ?").get(queryId) as Row | undefined;
    if (!row) return null;
    return { query_id: String(row.query_id), raw_sha256: String(row.raw_sha256), query_text: row.query_text === null ? null : String(row.query_text), char_count: Number(row.char_count), metadata: JSON.parse(String(row.metadata_json)) as Record<string, string>, created_at: String(row.created_at), expires_at: String(row.expires_at) };
  }

  listQueries(limit: number): (Omit<QueryRecord, "query_text"> & { compilations: number })[] {
    const rows = this.db.prepare("SELECT q.query_id, q.raw_sha256, q.char_count, q.metadata_json, q.created_at, q.expires_at, (SELECT COUNT(*) FROM compilations c WHERE c.query_id = q.query_id) AS compilations FROM queries q ORDER BY q.created_at DESC, q.query_id LIMIT ?").all(limit) as Row[];
    return rows.map((row) => ({ query_id: String(row.query_id), raw_sha256: String(row.raw_sha256), char_count: Number(row.char_count), metadata: JSON.parse(String(row.metadata_json)) as Record<string, string>, created_at: String(row.created_at), expires_at: String(row.expires_at), compilations: Number(row.compilations) }));
  }

  saveCompilation(record: Omit<CompilationRecord, "sequence" | "created_at">, base?: string): CompilationRecord {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (base && this.latestCompilation(record.query_id)?.compilation_id !== base) {
        throw new RevisionConflict("A newer revision exists. Reopen history before editing.");
      }
      const saved = this.insertCompilation(record);
      this.db.exec("COMMIT");
      return saved;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  compilation(queryId: string, id: string): CompilationRecord | null {
    const row = this.db.prepare("SELECT * FROM compilations WHERE query_id = ? AND compilation_id = ?").get(queryId, id) as Row | undefined;
    return row ? this.toCompilation(row) : null;
  }

  private insertCompilation(record: Omit<CompilationRecord, "sequence" | "created_at">): CompilationRecord {
    const sequence = Number((this.db.prepare("SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM compilations WHERE query_id = ?").get(record.query_id) as Row).next);
    const createdAt = new Date().toISOString();
    this.db.prepare("INSERT INTO compilations (compilation_id, query_id, sequence, status, optimization_profile, model_profile, semantic_provider, overrides_json, package_id, package_sha256, package_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(record.compilation_id, record.query_id, sequence, record.status, record.optimization_profile, record.model_profile, record.semantic_provider, JSON.stringify(record.overrides), record.package_id, record.package_sha256, record.package_json, createdAt);
    this.audit(record.query_id, "compiled", { compilation_id: record.compilation_id, status: record.status, package_sha256: record.package_sha256 });
    return { ...record, sequence, created_at: createdAt };
  }

  private toCompilation(row: Row): CompilationRecord {
    return { compilation_id: String(row.compilation_id), query_id: String(row.query_id), sequence: Number(row.sequence), status: String(row.status) as CompilationRecord["status"], optimization_profile: String(row.optimization_profile), model_profile: String(row.model_profile), semantic_provider: String(row.semantic_provider), overrides: JSON.parse(String(row.overrides_json)) as unknown[], package_id: String(row.package_id), package_sha256: String(row.package_sha256), package_json: String(row.package_json), created_at: String(row.created_at) };
  }

  latestCompilation(queryId: string): CompilationRecord | null {
    const row = this.db.prepare("SELECT * FROM compilations WHERE query_id = ? ORDER BY sequence DESC LIMIT 1").get(queryId) as Row | undefined;
    return row ? this.toCompilation(row) : null;
  }

  listCompilations(queryId: string): CompilationSummary[] {
    // History only needs metadata. Avoid reading every saved package and private edit.
    return this.db.prepare(`
      SELECT compilation_id, query_id, sequence, status, optimization_profile, model_profile,
             semantic_provider, package_id, package_sha256, created_at
      FROM compilations WHERE query_id = ? ORDER BY sequence DESC
    `).all(queryId) as unknown as CompilationSummary[];
  }

  audit(queryId: string | null, event: string, detail: Record<string, unknown>): void {
    this.db.prepare("INSERT INTO audit_events (query_id, event, detail_json, created_at) VALUES (?, ?, ?, ?)").run(queryId, event, JSON.stringify(detail), new Date().toISOString());
  }

  auditEvents(queryId: string): { event: string; detail: unknown; created_at: string }[] {
    return (this.db.prepare("SELECT event, detail_json, created_at FROM audit_events WHERE query_id = ? ORDER BY event_id").all(queryId) as Row[]).map((row) => ({ event: String(row.event), detail: JSON.parse(String(row.detail_json)), created_at: String(row.created_at) }));
  }

  purgeExpired(now = new Date()): number {
    const result = this.db.prepare("DELETE FROM queries WHERE expires_at <= ?").run(now.toISOString());
    const removed = Number(result.changes);
    if (removed > 0) this.audit(null, "retention_purge", { removed });
    return removed;
  }

  close(): void {
    this.db.close();
  }
}
