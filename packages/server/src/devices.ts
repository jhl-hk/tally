import type { Database } from "bun:sqlite";

export interface DeviceRow {
  id: number;
  hostname: string;
  label: string | null;
  aliases: string[];
  firstSeen: string;
  lastSeen: string;
  lastSyncAt: string | null;
  ompVersion: string | null;
  extensionVersion: string | null;
  calls: number;
}

function resolve(db: Database, id: number): number {
  let current = id;
  for (let i = 0; i < 16; i++) {
    const row = db.query("SELECT merged_into FROM devices WHERE id = ?").get(current) as { merged_into: number | null } | null;
    if (!row?.merged_into) return current;
    current = row.merged_into;
  }
  return current;
}

export function upsertDevice(
  db: Database,
  d: { hostname: string; ompVersion: string; extensionVersion: string },
  now: string,
): number {
  db.query(
    `INSERT INTO devices (hostname, first_seen, last_seen, last_sync_at, omp_version, extension_version)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(hostname) DO UPDATE SET
       last_seen = excluded.last_seen,
       last_sync_at = excluded.last_sync_at,
       omp_version = excluded.omp_version,
       extension_version = excluded.extension_version`,
  ).run(d.hostname, now, now, now, d.ompVersion, d.extensionVersion);
  const row = db.query("SELECT id FROM devices WHERE hostname = ?").get(d.hostname) as { id: number };
  const target = resolve(db, row.id);
  if (target !== row.id) {
    db.query("UPDATE devices SET last_seen = ?, last_sync_at = ?, omp_version = ?, extension_version = ? WHERE id = ?").run(
      now,
      now,
      d.ompVersion,
      d.extensionVersion,
      target,
    );
  }
  return target;
}

export function renameDevice(db: Database, id: number, label: string): void {
  const trimmed = label.trim();
  db.query("UPDATE devices SET label = ? WHERE id = ?").run(trimmed || null, id);
}

export function mergeDevice(db: Database, sourceId: number, targetId: number): void {
  const target = resolve(db, targetId);
  if (sourceId === target) throw new Error("cannot merge a device into itself");
  const exists = db.query("SELECT COUNT(*) AS n FROM devices WHERE id IN (?, ?)").get(sourceId, target) as { n: number };
  if (exists.n !== 2) throw new Error("unknown device");
  db.transaction(() => {
    db.query("UPDATE devices SET merged_into = ? WHERE id = ? OR merged_into = ?").run(target, sourceId, sourceId);
    db.query("UPDATE calls SET device_id = ? WHERE device_id = ?").run(target, sourceId);
    db.query("UPDATE sessions SET device_id = ? WHERE device_id = ?").run(target, sourceId);
  })();
}

export function listDevices(db: Database): DeviceRow[] {
  const rows = db
    .query(
      `SELECT d.id, d.hostname, d.label, d.first_seen AS firstSeen, d.last_seen AS lastSeen,
              d.last_sync_at AS lastSyncAt, d.omp_version AS ompVersion, d.extension_version AS extensionVersion,
              (SELECT COUNT(*) FROM calls c WHERE c.device_id = d.id) AS calls
       FROM devices d WHERE d.merged_into IS NULL ORDER BY d.last_sync_at DESC`,
    )
    .all() as Omit<DeviceRow, "aliases">[];
  const aliases = db.query("SELECT hostname, merged_into FROM devices WHERE merged_into IS NOT NULL").all() as {
    hostname: string;
    merged_into: number;
  }[];
  return rows.map((r) => ({
    ...r,
    aliases: aliases.filter((a) => a.merged_into === r.id).map((a) => a.hostname),
  }));
}
