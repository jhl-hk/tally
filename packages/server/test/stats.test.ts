import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { openDb } from "../src/db";
import { parseFilters } from "../src/filters";
import { ingestBatch } from "../src/ingest";
import { activeCounts, activity, daily, filterOptions, groupBy, sessionDetail, sessionsList, totals } from "../src/stats";
import { makeBatch, makeCall, makeSession } from "./helpers";
import { tempDbPath, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

const NOW = Date.parse("2026-12-01T12:00:00Z");
let db: Database;

beforeAll(() => {
  db = openDb(tempDbPath());
  // mac: session s1 (alpha) with a subagent s1c; linux: session s2 (beta)
  ingestBatch(
    db,
    makeBatch(
      [
        makeCall({ sessionId: "s1", entryId: "a", ts: "2026-12-01T01:00:00Z" }),
        makeCall({ sessionId: "s1", entryId: "b", ts: "2026-12-01T02:00:00Z", purpose: "compaction:summary", stopReason: "error", errorMessage: "overloaded" }),
        makeCall({ sessionId: "s1c", entryId: "a", ts: "2026-12-01T03:00:00Z", agentType: "sub", model: "gpt-5" , provider: "openai" }),
      ],
      "mac",
      [makeSession({ sessionId: "s1" }), makeSession({ sessionId: "s1c", parentSessionId: "s1", title: "" })],
    ),
  );
  ingestBatch(
    db,
    makeBatch(
      [makeCall({ sessionId: "s2", entryId: "a", ts: "2026-11-29T10:00:00Z", input: 1000, cacheRead: 0, cacheWrite: 0, output: 10, costTotal: 1, durationMs: null, ttftMs: null })],
      "linux",
      [makeSession({ sessionId: "s2", project: "/work/beta", title: "Beta" })],
    ),
  );
});

const f = (q: Record<string, string> = {}) => parseFilters({ range: "7d", ...q }, "UTC", NOW);

describe("totals", () => {
  test("matches hand-computed sums", () => {
    const t = totals(db, f());
    expect(t.calls).toBe(4);
    expect(t.input).toBe(100 * 3 + 1000);
    expect(t.cacheRead).toBe(800 * 3);
    expect(t.totalTokens).toBe((100 + 50 + 800 + 100) * 3 + 1010);
    expect(t.cost).toBeCloseTo(0.004 * 3 + 1, 10);
    expect(t.cacheHitRate).toBeCloseTo(2400 / (1300 + 2400 + 300), 10);
    expect(t.errors).toBe(1);
    expect(t.errorRate).toBe(0.25);
    expect(t.tokensPerSecond).toBeCloseTo(150 / 6, 10);
    expect(t.avgTtftMs).toBe(500);
  });
  test("filters by range", () => {
    expect(totals(db, f({ range: "today" })).calls).toBe(3);
  });
  test("filters by project through sessions", () => {
    expect(totals(db, f({ project: "/work/beta" })).calls).toBe(1);
  });
  test("filters by agent type and purpose", () => {
    expect(totals(db, f({ agentType: "sub" })).calls).toBe(1);
    expect(totals(db, f({ purpose: "compaction:summary" })).calls).toBe(1);
  });
  test("empty range gives zeros and null rates", () => {
    const t = totals(db, f({ range: "custom", from: "2025-01-01", to: "2025-01-02" }));
    expect(t.calls).toBe(0);
    expect(t.cacheHitRate).toBeNull();
    expect(t.errorRate).toBeNull();
  });
});

describe("groupBy", () => {
  test("by device uses hostnames", () => {
    const rows = groupBy(db, f(), "device");
    expect(rows.map((r) => [r.label, r.calls]).sort()).toEqual([["linux", 1], ["mac", 3]]);
  });
  test("by model", () => {
    const rows = groupBy(db, f(), "model");
    expect(rows.find((r) => r.key === "gpt-5")?.calls).toBe(1);
  });
  test("sorts by a whitelisted column", () => {
    expect(groupBy(db, f(), "device", "calls").map((r) => r.label)).toEqual(["mac", "linux"]);
    expect(groupBy(db, f(), "device", "calls", "asc").map((r) => r.label)).toEqual(["linux", "mac"]);
    expect(groupBy(db, f(), "day", "calls").map((r) => r.key)).toEqual(["2026-12-01", "2026-11-29"]);
  });
  test("sorts by total tokens", () => {
    expect(groupBy(db, f(), "device", "totalTokens").map((r) => [r.label, r.totalTokens])).toEqual([
      ["mac", 3150],
      ["linux", 1010],
    ]);
  });
  test("by day in a time zone", () => {
    const rows = groupBy(db, f(), "day");
    expect(rows.map((r) => [r.key, r.calls])).toEqual([["2026-11-29", 1], ["2026-12-01", 3]]);
  });
});

describe("daily", () => {
  test("zero-fills every day in range", () => {
    const days = daily(db, f());
    expect(days).toHaveLength(7);
    expect(days[0]?.date).toBe("2026-11-25");
    expect(days.find((d) => d.date === "2026-11-30")?.totalTokens).toBe(0);
    expect(days.find((d) => d.date === "2026-11-29")?.cost).toBe(1);
  });
});

describe("activeCounts", () => {
  test("counts devices and models", () => {
    expect(activeCounts(db, f())).toEqual({ devices: 2, models: 2 });
  });
});

describe("sessions", () => {
  test("subagent usage rolls up into its parent", () => {
    const list = sessionsList(db, f());
    const s1 = list.find((s) => s.rootId === "s1");
    expect(s1).toMatchObject({ calls: 3, subagents: 1, title: "Alpha work", device: "mac" });
    expect(list[0]?.rootId).toBe("s1");
  });
  test("detail lists every call of the session and its subagents", () => {
    const d = sessionDetail(db, "s1");
    expect(d.sessions.map((s) => s.sessionId).sort()).toEqual(["s1", "s1c"]);
    expect(d.calls).toHaveLength(3);
  });
});

describe("activity", () => {
  test("newest first with paging", () => {
    const p1 = activity(db, f(), 1, 2);
    expect(p1.rows.map((r) => r.ts)).toEqual(["2026-12-01T03:00:00.000Z", "2026-12-01T02:00:00.000Z"]);
    expect(p1.hasMore).toBe(true);
    expect(p1.rows[1]?.errorMessage).toBe("overloaded");
    expect(activity(db, f(), 2, 2).hasMore).toBe(false);
  });
});

describe("filterOptions", () => {
  test("lists distinct values", () => {
    const o = filterOptions(db);
    expect(o.providers).toEqual(["anthropic", "openai"]);
    expect(o.projects).toEqual(["/work/alpha", "/work/beta"]);
    expect(o.devices.map((d) => d.label).sort()).toEqual(["linux", "mac"]);
  });
});
