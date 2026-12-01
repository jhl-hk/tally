import { describe, expect, test } from "bun:test";
import type { CallRecord, IngestBatch } from "@tally/shared";
import type { FileScan } from "../src/scan";
import { planBatches, postBatch } from "../src/upload";

const call = (sessionId: string, entryId: string) => ({ sessionId, entryId }) as CallRecord;
const scan = (id: string, n: number): FileScan => ({
  path: `/${id}.jsonl`,
  session: { sessionId: id, parentSessionId: null, project: "/p", title: "", startedAt: "2026-12-01T00:00:00.000Z" },
  calls: Array.from({ length: n }, (_, i) => call(id, `e${i}`)),
  badLines: 0,
  state: { offset: n, sessionId: id, title: "" },
  ompVersion: null,
});

describe("planBatches", () => {
  test("packs small files into one batch", () => {
    const batches = planBatches([scan("a", 2), scan("b", 3)], 10);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.calls).toHaveLength(5);
    expect(batches[0]?.completes.map((s) => s.path)).toEqual(["/a.jsonl", "/b.jsonl"]);
  });
  test("splits a large file and completes it in its last batch", () => {
    const batches = planBatches([scan("a", 25)], 10);
    expect(batches.map((b) => b.calls.length)).toEqual([10, 10, 5]);
    expect(batches.map((b) => b.completes.length)).toEqual([0, 0, 1]);
    expect(batches.every((b) => b.sessions[0]?.sessionId === "a")).toBe(true);
  });
  test("keeps session-only scans", () => {
    const batches = planBatches([scan("a", 0)], 10);
    expect(batches[0]?.sessions).toHaveLength(1);
    expect(batches[0]?.completes).toHaveLength(1);
  });
});

describe("postBatch", () => {
  const batch: IngestBatch = { hostname: "h", ompVersion: "v", extensionVersion: "e", sessions: [], calls: [] };
  const respond = (status: number, body: unknown = {}) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  test("sends bearer token to /api/ingest", async () => {
    let seen: Request | undefined;
    const f = (async (input: URL, init: RequestInit) => {
      seen = new Request(input, init);
      return new Response(JSON.stringify({ accepted: 1, duplicates: 0, rejected: 0 }));
    }) as unknown as typeof fetch;
    const r = await postBatch("https://tally.example.com", "tok", batch, f);
    expect(r).toEqual({ ok: true, result: { accepted: 1, duplicates: 0, rejected: 0 } });
    expect(seen?.url).toBe("https://tally.example.com/api/ingest");
    expect(seen?.headers.get("authorization")).toBe("Bearer tok");
  });
  test("maps 401", async () => {
    expect(await postBatch("https://x", "t", batch, respond(401))).toEqual({ ok: false, error: "unauthorized", status: 401 });
  });
  test("maps 5xx", async () => {
    expect(await postBatch("https://x", "t", batch, respond(503))).toEqual({ ok: false, error: "server", status: 503 });
  });
  test("maps network failure", async () => {
    const f = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await postBatch("https://x", "t", batch, f)).toEqual({ ok: false, error: "network" });
  });
});
