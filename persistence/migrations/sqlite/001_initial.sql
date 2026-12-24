CREATE TABLE IF NOT EXISTS queries (
  query_id TEXT PRIMARY KEY,
  raw_sha256 TEXT NOT NULL,
  query_text TEXT,
  char_count INTEGER NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS compilations (
  compilation_id TEXT PRIMARY KEY,
  query_id TEXT NOT NULL REFERENCES queries(query_id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sealed', 'invalid')),
  optimization_profile TEXT NOT NULL,
  model_profile TEXT NOT NULL,
  semantic_provider TEXT NOT NULL,
  overrides_json TEXT NOT NULL DEFAULT '[]',
  package_id TEXT NOT NULL,
  package_sha256 TEXT NOT NULL,
  package_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (query_id, sequence)
);

CREATE INDEX IF NOT EXISTS compilations_by_query ON compilations (query_id, sequence DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  query_id TEXT,
  event TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS queries_by_expiry ON queries (expires_at);
