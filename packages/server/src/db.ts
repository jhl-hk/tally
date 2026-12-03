import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/** Env vars the server refuses to start without. */
export const REQUIRED_ENV = ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "TALLY_BASE_URL", "TALLY_ALLOWED_AID"] as const;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY,
  hostname TEXT NOT NULL UNIQUE,
  label TEXT,
  merged_into INTEGER REFERENCES devices(id),
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  last_sync_at TEXT,
  omp_version TEXT,
  extension_version TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  device_id INTEGER NOT NULL,
  parent_session_id TEXT,
  project TEXT NOT NULL,
  title TEXT NOT NULL,
  started_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_parent ON sessions(parent_session_id);
CREATE INDEX IF NOT EXISTS sessions_project ON sessions(project);
CREATE TABLE IF NOT EXISTS calls (
  session_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  device_id INTEGER NOT NULL,
  ts TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  api TEXT NOT NULL,
  agent_type TEXT NOT NULL,
  purpose TEXT NOT NULL,
  input INTEGER NOT NULL,
  output INTEGER NOT NULL,
  cache_read INTEGER NOT NULL,
  cache_write INTEGER NOT NULL,
  reasoning INTEGER NOT NULL,
  total_tokens INTEGER NOT NULL,
  premium_requests REAL NOT NULL,
  cost_input REAL NOT NULL,
  cost_output REAL NOT NULL,
  cost_cache_read REAL NOT NULL,
  cost_cache_write REAL NOT NULL,
  cost_total REAL NOT NULL,
  duration_ms INTEGER,
  ttft_ms INTEGER,
  stop_reason TEXT NOT NULL,
  error_message TEXT,
  PRIMARY KEY (session_id, entry_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts);
CREATE INDEX IF NOT EXISTS calls_model_ts ON calls(model, ts);
CREATE INDEX IF NOT EXISTS calls_device_ts ON calls(device_id, ts);
CREATE INDEX IF NOT EXISTS calls_purpose_ts ON calls(purpose, ts);
CREATE TABLE IF NOT EXISTS ingest_tokens (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  return db;
}

export function getSessionSecret(db: Database): string {
  const row = db.query("SELECT value FROM settings WHERE key = 'session_secret'").get() as { value: string } | null;
  if (row) return row.value;
  const secret = randomBytes(32).toString("hex");
  db.query("INSERT INTO settings (key, value) VALUES ('session_secret', ?)").run(secret);
  return secret;
}
