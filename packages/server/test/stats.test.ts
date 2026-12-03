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

describe("nested subagents", () => {
  test("roll up to the root session even when ingested before their parents", () => {
    const nested = openDb(tempDbPath());
    // r → m → leaf; the leaf arrives first, the middle session last
    ingestBatch(
      nested,
      makeBatch(
        [makeCall({ sessionId: "leaf", entryId: "a", ts: "2026-12-01T03:00:00Z", agentType: "sub" })],
        "mac",
        [makeSession({ sessionId: "leaf", parentSessionId: "m", title: "" })],
      ),
    );
    ingestBatch(
      nested,
      makeBatch([makeCall({ sessionId: "r", entryId: "a", ts: "2026-12-01T01:00:00Z" })], "mac", [
        makeSession({ sessionId: "r", title: "Root" }),
      ]),
    );
    // before the middle session is known the leaf groups under it
    expect(sessionsList(nested, f()).rows.map((s) => s.rootId).sort()).toEqual(["m", "r"]);
    ingestBatch(
      nested,
      makeBatch(
        [makeCall({ sessionId: "m", entryId: "a", ts: "2026-12-01T02:00:00Z", agentType: "sub" })],
        "mac",
        [makeSession({ sessionId: "m", parentSessionId: "r", title: "" })],
      ),
    );
    const { rows } = sessionsList(nested, f());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rootId: "r", title: "Root", calls: 3, subagents: 2 });
    const d = sessionDetail(nested, "r");
    expect(d.sessions.map((s) => s.sessionId).sort()).toEqual(["leaf", "m", "r"]);
    expect(d.calls.map((c) => c.sessionId)).toEqual(["r", "m", "leaf"]);
    nested.close();
  });
});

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
    const { rows: list, hasMore } = sessionsList(db, f());
    expect(hasMore).toBe(false);
    const s1 = list.find((s) => s.rootId === "s1");
    expect(s1).toMatchObject({ calls: 3, subagents: 1, title: "Alpha work", device: "mac" });
    expect(list[0]?.rootId).toBe("s1");
  });
  test("pages newest first", () => {
    const p1 = sessionsList(db, f(), 1, 1);
    expect(p1.rows.map((s) => s.rootId)).toEqual(["s1"]);
    expect(p1.hasMore).toBe(true);
    const p2 = sessionsList(db, f(), 2, 1);
    expect(p2.rows.map((s) => s.rootId)).toEqual(["s2"]);
    expect(p2.hasMore).toBe(false);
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
    const o = filterOptions(db, f());
    expect(o.providers).toEqual(["anthropic", "openai"]);
    expect(o.projects).toEqual(["/work/alpha", "/work/beta"]);
    expect(o.devices.map((d) => d.label).sort()).toEqual(["linux", "mac"]);
  });
  test("limits values to the selected range", () => {
    const o = filterOptions(db, f({ range: "custom", from: "2026-11-29", to: "2026-11-29" }));
    expect(o.providers).toEqual(["anthropic"]);
    expect(o.projects).toEqual(["/work/beta"]);
  });
});

describe("half-hour time zones", () => {
  test("a call just after local midnight lands on that local day", () => {
    const kdb = openDb(tempDbPath());
    ingestBatch(kdb, makeBatch([makeCall({ sessionId: "k1", entryId: "a", ts: "2026-12-02T18:45:00Z", costTotal: 1 })], "mac", [makeSession({ sessionId: "k1" })]));
    const kf = parseFilters({ range: "custom", from: "2026-12-03", to: "2026-12-03" }, "Asia/Kolkata", NOW);
    expect(totals(kdb, kf).cost).toBe(1);
    expect(daily(kdb, kf)).toEqual([{ date: "2026-12-03", totalTokens: expect.any(Number), cost: 1 }]);
    expect(groupBy(kdb, kf, "day").map((r) => r.key)).toEqual(["2026-12-03"]);
    kdb.close();
  });
});

describe("parseFilters", () => {
  test("rejects impossible dates and spans over 366 days", () => {
    for (const [from, to] of [["2026-02-31", "2026-03-01"], ["2025-01-01", "2026-01-02"], ["0001-01-01", "9999-12-31"]]) {
      const p = parseFilters({ range: "custom", from, to }, "UTC", NOW);
      expect(p.range).toBe("7d");
      expect(p.fromDate).toBe("2026-11-25");
    }
    expect(parseFilters({ range: "custom", from: "2025-01-01", to: "2026-01-01" }, "UTC", NOW).toDate).toBe("2026-01-01");
  });
});
