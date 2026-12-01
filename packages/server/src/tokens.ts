import type { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";

export interface TokenRow {
  id: number;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createIngestToken(db: Database, name: string, now = new Date()): string {
  const token = `tly_${randomBytes(32).toString("base64url")}`;
  db.query("INSERT INTO ingest_tokens (name, token_hash, created_at) VALUES (?, ?, ?)").run(
    name,
    hash(token),
    now.toISOString(),
  );
  return token;
}

export function verifyIngestToken(db: Database, token: string, now = new Date()): boolean {
  const row = db
    .query("SELECT id FROM ingest_tokens WHERE token_hash = ? AND revoked_at IS NULL")
    .get(hash(token)) as { id: number } | null;
  if (!row) return false;
  db.query("UPDATE ingest_tokens SET last_used_at = ? WHERE id = ?").run(now.toISOString(), row.id);
  return true;
}

export function revokeIngestToken(db: Database, id: number, now = new Date()): void {
  db.query("UPDATE ingest_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now.toISOString(), id);
}

export function listIngestTokens(db: Database): TokenRow[] {
  return db
    .query(
      `SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt, revoked_at AS revokedAt
       FROM ingest_tokens ORDER BY id DESC`,
    )
    .all() as TokenRow[];
}
