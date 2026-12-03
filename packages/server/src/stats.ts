import type { Database } from "bun:sqlite";
import type { Filters } from "./filters";
import { addDays, localDate } from "./timezone";

export type Dimension = "day" | "device" | "provider" | "model" | "project" | "session" | "agentType" | "purpose";
export const DIMENSIONS: Dimension[] = ["day", "device", "provider", "model", "project", "session", "agentType", "purpose"];

export interface Metrics {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  totalTokens: number;
  cost: number;
  costInput: number;
  costOutput: number;
  costCacheRead: number;
  costCacheWrite: number;
  errors: number;
  cacheHitRate: number | null;
  errorRate: number | null;
  avgTtftMs: number | null;
  tokensPerSecond: number | null;
}

export interface CallRow {
  sessionId: string;
  entryId: string;
  ts: string;
  device: string;
  provider: string;
  model: string;
  agentType: string;
  purpose: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  cost: number;
  durationMs: number | null;
  ttftMs: number | null;
  stopReason: string;
  errorMessage: string | null;
}

export type SessionSummary = Metrics & {
  rootId: string;
  title: string;
  project: string;
  device: string;
  firstTs: string;
  lastTs: string;
  subagents: number;
};

const FROM = `FROM calls c
  LEFT JOIN sessions s ON s.session_id = c.session_id
  LEFT JOIN devices d ON d.id = c.device_id`;

/** Guards the session-tree walks against parent cycles. */
const MAX_DEPTH = 32;

/**
 * Maps every subagent session to the top of its parent chain. A chain stops at a session with no
 * parent or at a parent that has not been ingested yet, so subagents of subagents roll up to the
 * root. Sessions without a parent are absent; callers fall back to the session itself.
 */
const ROOTS = `WITH RECURSIVE up(session_id, cur, depth) AS (
    SELECT session_id, parent_session_id, 1 FROM sessions WHERE parent_session_id IS NOT NULL
    UNION ALL
    SELECT up.session_id, p.parent_session_id, up.depth + 1
    FROM up JOIN sessions p ON p.session_id = up.cur
    WHERE p.parent_session_id IS NOT NULL AND up.depth < ${MAX_DEPTH}
  ),
  roots(session_id, root_id) AS MATERIALIZED (
    SELECT session_id, cur FROM up
    WHERE NOT EXISTS (SELECT 1 FROM sessions p WHERE p.session_id = up.cur AND p.parent_session_id IS NOT NULL)
  )`;

const SUMS = `COUNT(*) AS calls,
  COALESCE(SUM(c.input), 0) AS input,
  COALESCE(SUM(c.output), 0) AS output,
  COALESCE(SUM(c.cache_read), 0) AS cacheRead,
  COALESCE(SUM(c.cache_write), 0) AS cacheWrite,
  COALESCE(SUM(c.reasoning), 0) AS reasoning,
  COALESCE(SUM(c.cost_total), 0) AS cost,
  COALESCE(SUM(c.cost_input), 0) AS costInput,
  COALESCE(SUM(c.cost_output), 0) AS costOutput,
  COALESCE(SUM(c.cost_cache_read), 0) AS costCacheRead,
  COALESCE(SUM(c.cost_cache_write), 0) AS costCacheWrite,
  COALESCE(SUM(c.stop_reason = 'error'), 0) AS errors,
  AVG(c.ttft_ms) AS avgTtftMs,
  COALESCE(SUM(CASE WHEN c.duration_ms > 0 THEN c.output END), 0) AS tpsOutput,
  COALESCE(SUM(CASE WHEN c.duration_ms > 0 THEN c.duration_ms END), 0) AS tpsDuration`;

const CALL_COLUMNS = `c.session_id AS sessionId, c.entry_id AS entryId, c.ts, COALESCE(d.label, d.hostname) AS device,
  c.provider, c.model, c.agent_type AS agentType, c.purpose, c.input, c.output, c.cache_read AS cacheRead,
  c.cache_write AS cacheWrite, c.reasoning, c.cost_total AS cost, c.duration_ms AS durationMs, c.ttft_ms AS ttftMs,
  c.stop_reason AS stopReason, c.error_message AS errorMessage`;

type Raw = Omit<Metrics, "totalTokens" | "cacheHitRate" | "errorRate" | "tokensPerSecond"> & {
  tpsOutput: number;
  tpsDuration: number;
};

function derive<T extends Raw>(r: T): Omit<T, "tpsOutput" | "tpsDuration"> & Metrics {
  const { tpsOutput, tpsDuration, ...rest } = r;
  const hitDenominator = r.input + r.cacheRead + r.cacheWrite;
  return {
    ...rest,
    totalTokens: r.input + r.output + r.cacheRead + r.cacheWrite,
    cacheHitRate: hitDenominator > 0 ? r.cacheRead / hitDenominator : null,
    errorRate: r.calls > 0 ? r.errors / r.calls : null,
    avgTtftMs: r.avgTtftMs === null ? null : Math.round(r.avgTtftMs),
    tokensPerSecond: tpsDuration > 0 ? tpsOutput / (tpsDuration / 1000) : null,
  };
}

function where(f: Filters): { sql: string; params: (string | number)[] } {
  const parts = ["c.ts >= ?", "c.ts < ?"];
  const params: (string | number)[] = [f.from, f.to];
  if (f.device !== undefined) {
    parts.push("c.device_id = ?");
    params.push(f.device);
  }
  if (f.provider) {
    parts.push("c.provider = ?");
    params.push(f.provider);
  }
  if (f.model) {
    parts.push("c.model = ?");
    params.push(f.model);
  }
  if (f.project) {
    parts.push("s.project = ?");
    params.push(f.project);
  }
  if (f.agentType) {
    parts.push("c.agent_type = ?");
    params.push(f.agentType);
  }
  if (f.purpose) {
    parts.push("c.purpose = ?");
    params.push(f.purpose);
  }
  return { sql: `WHERE ${parts.join(" AND ")}`, params };
}

export function totals(db: Database, f: Filters): Metrics {
  const w = where(f);
  return derive(db.query(`SELECT ${SUMS} ${FROM} ${w.sql}`).get(...w.params) as Raw);
}

export function activeCounts(db: Database, f: Filters): { devices: number; models: number } {
  const w = where(f);
  return db
    .query(`SELECT COUNT(DISTINCT c.device_id) AS devices, COUNT(DISTINCT c.model) AS models ${FROM} ${w.sql}`)
    .get(...w.params) as { devices: number; models: number };
}

const KEY_SQL: Record<Exclude<Dimension, "day">, { key: string; label: string }> = {
  device: { key: "CAST(c.device_id AS TEXT)", label: "COALESCE(d.label, d.hostname)" },
  provider: { key: "c.provider", label: "c.provider" },
  model: { key: "c.model", label: "c.model" },
  project: { key: "COALESCE(s.project, '')", label: "COALESCE(s.project, '')" },
  session: { key: "c.session_id", label: "COALESCE(NULLIF(s.title, ''), c.session_id)" },
  agentType: { key: "c.agent_type", label: "c.agent_type" },
  purpose: { key: "c.purpose", label: "c.purpose" },
};

type Grouped = Metrics & { key: string; label: string };

/** Quarter-hour buckets: every real UTC offset is a multiple of 15 minutes, so each bucket maps to one local day. */
function hourly(db: Database, f: Filters): (Raw & { hour: string })[] {
  const w = where(f);
  return db
    .query(`SELECT strftime('%Y-%m-%dT%H:', c.ts) || printf('%02d', CAST(strftime('%M', c.ts) AS INTEGER) / 15 * 15) || ':00Z' AS hour, ${SUMS} ${FROM} ${w.sql} GROUP BY hour ORDER BY hour`)
    .all(...w.params) as (Raw & { hour: string })[];
}

function addRaw(a: Raw, b: Raw): Raw {
  const out = { ...a };
  for (const k of Object.keys(b) as (keyof Raw)[]) {
    if (k === "avgTtftMs") continue;
    (out[k] as number) = (a[k] as number) + (b[k] as number);
  }
  // weighted by calls; approximate when some calls lack ttft
  const ta = a.avgTtftMs;
  const tb = b.avgTtftMs;
  out.avgTtftMs = ta === null ? tb : tb === null ? ta : (ta * a.calls + tb * b.calls) / (a.calls + b.calls);
  return out;
}

const ZERO: Raw = {
  calls: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: 0,
  cost: 0,
  costInput: 0,
  costOutput: 0,
  costCacheRead: 0,
  costCacheWrite: 0,
  errors: 0,
  avgTtftMs: null,
  tpsOutput: 0,
  tpsDuration: 0,
};

function byLocalDay(db: Database, f: Filters): Map<string, Raw> {
  const days = new Map<string, Raw>();
  for (const { hour, ...raw } of hourly(db, f)) {
    const day = localDate(Date.parse(hour), f.tz);
    days.set(day, addRaw(days.get(day) ?? ZERO, raw));
  }
  return days;
}

export type SortKey = "calls" | "input" | "output" | "cacheRead" | "cacheWrite" | "totalTokens" | "cacheHitRate" | "cost";
export const SORT_KEYS: SortKey[] = ["calls", "input", "output", "cacheRead", "cacheWrite", "totalTokens", "cacheHitRate", "cost"];
export type SortDir = "asc" | "desc";

/** Rows ordered by `sort` (descending unless `dir` is asc). Without a sort: days by date, others by cost. */
export function groupBy(db: Database, f: Filters, dim: Dimension, sort?: SortKey, dir: SortDir = "desc"): Grouped[] {
  let rows: Grouped[];
  if (dim === "day") {
    rows = [...byLocalDay(db, f).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, raw]) => ({ key: day, label: day, ...derive(raw) }));
  } else {
    const k = KEY_SQL[dim];
    const w = where(f);
    rows = (
      db
        .query(`SELECT ${k.key} AS key, ${k.label} AS label, ${SUMS} ${FROM} ${w.sql} GROUP BY ${k.key} ORDER BY cost DESC, calls DESC`)
        .all(...w.params) as (Raw & { key: string; label: string })[]
    ).map((r) => derive(r));
  }
  if (!sort) return rows;
  const sign = dir === "asc" ? 1 : -1;
  return rows.sort((a, b) => sign * ((a[sort] ?? -1) - (b[sort] ?? -1)));
}

export function daily(db: Database, f: Filters): { date: string; totalTokens: number; cost: number }[] {
  const days = byLocalDay(db, f);
  const out: { date: string; totalTokens: number; cost: number }[] = [];
  for (let d = f.fromDate; d <= f.toDate; d = addDays(d, 1)) {
    const m = derive(days.get(d) ?? ZERO);
    out.push({ date: d, totalTokens: m.totalTokens, cost: m.cost });
  }
  return out;
}

export function sessionsList(
  db: Database,
  f: Filters,
  page = 1,
  pageSize = 100,
): { rows: SessionSummary[]; hasMore: boolean } {
  const w = where(f);
  const offset = (Math.max(1, page) - 1) * pageSize;
  const rows = db
    .query(
      `${ROOTS}
       SELECT COALESCE(r.root_id, c.session_id) AS rootId,
              MIN(c.ts) AS firstTs, MAX(c.ts) AS lastTs,
              COUNT(DISTINCT CASE WHEN COALESCE(r.root_id, c.session_id) <> c.session_id THEN c.session_id END) AS subagents,
              ${SUMS}
       ${FROM} LEFT JOIN roots r ON r.session_id = c.session_id ${w.sql}
       GROUP BY rootId ORDER BY lastTs DESC, rootId LIMIT ? OFFSET ?`,
    )
    .all(...w.params, pageSize + 1, offset) as (Raw & { rootId: string; firstTs: string; lastTs: string; subagents: number })[];
  const meta = db.query(
    `SELECT s.title, s.project, COALESCE(d.label, d.hostname) AS device
     FROM sessions s LEFT JOIN devices d ON d.id = s.device_id WHERE s.session_id = ?`,
  );
  const summaries = rows.slice(0, pageSize).map((r) => {
    const m = (meta.get(r.rootId) as { title: string; project: string; device: string } | null) ?? {
      title: "",
      project: "",
      device: "",
    };
    return { ...derive(r), ...m, title: m.title || r.rootId };
  });
  return { rows: summaries, hasMore: rows.length > pageSize };
}

export function sessionDetail(
  db: Database,
  rootId: string,
): { sessions: { sessionId: string; parentSessionId: string | null; title: string; project: string }[]; calls: CallRow[] } {
  const tree = `WITH RECURSIVE tree(session_id, depth) AS (
      SELECT ?, 0
      UNION
      SELECT s.session_id, tree.depth + 1 FROM sessions s JOIN tree ON s.parent_session_id = tree.session_id
      WHERE tree.depth < ${MAX_DEPTH}
    )`;
  const sessions = db
    .query(
      `${tree}
       SELECT s.session_id AS sessionId, s.parent_session_id AS parentSessionId, s.title, s.project
       FROM sessions s WHERE s.session_id IN (SELECT session_id FROM tree) ORDER BY s.started_at`,
    )
    .all(rootId) as { sessionId: string; parentSessionId: string | null; title: string; project: string }[];
  const calls = db
    .query(
      `${tree}
       SELECT ${CALL_COLUMNS} ${FROM}
       WHERE c.session_id IN (SELECT session_id FROM tree) ORDER BY c.ts`,
    )
    .all(rootId) as CallRow[];
  return { sessions, calls };
}

export function activity(db: Database, f: Filters, page: number, pageSize = 100): { rows: CallRow[]; hasMore: boolean } {
  const w = where(f);
  const offset = (Math.max(1, page) - 1) * pageSize;
  const rows = db
    .query(`SELECT ${CALL_COLUMNS} ${FROM} ${w.sql} ORDER BY c.ts DESC LIMIT ? OFFSET ?`)
    .all(...w.params, pageSize + 1, offset) as CallRow[];
  return { rows: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

/** Choices for the filter bar, limited to values seen in the selected date range. */
export function filterOptions(db: Database, f: Filters): {
  devices: { id: number; label: string }[];
  providers: string[];
  models: string[];
  projects: string[];
  purposes: string[];
} {
  const col = (sql: string) => (db.query(sql).all(f.from, f.to) as { v: string }[]).map((r) => r.v);
  return {
    devices: db
      .query("SELECT id, COALESCE(label, hostname) AS label FROM devices WHERE merged_into IS NULL ORDER BY label")
      .all() as { id: number; label: string }[],
    providers: col("SELECT DISTINCT provider AS v FROM calls WHERE ts >= ? AND ts < ? ORDER BY v"),
    models: col("SELECT DISTINCT model AS v FROM calls WHERE ts >= ? AND ts < ? ORDER BY v"),
    projects: col(
      "SELECT DISTINCT s.project AS v FROM calls c JOIN sessions s ON s.session_id = c.session_id WHERE c.ts >= ? AND c.ts < ? ORDER BY v",
    ),
    purposes: col("SELECT DISTINCT purpose AS v FROM calls WHERE ts >= ? AND ts < ? ORDER BY v"),
  };
}
