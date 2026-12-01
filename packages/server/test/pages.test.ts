import { beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { openDb } from "../src/db";
import { ingestBatch } from "../src/ingest";
import { makeBatch, makeCall, makeSession, sessionCookie } from "./helpers";
import { tempDbPath } from "./tmp";

const SECRET = "p".repeat(64);
let app: ReturnType<typeof createApp>;
let cookie: string;

beforeAll(async () => {
  const db = openDb(tempDbPath());
  const today = new Date().toISOString();
  ingestBatch(
    db,
    makeBatch(
      [
        makeCall({ sessionId: "s1", entryId: "a", ts: today }),
        makeCall({ sessionId: "s1", entryId: "b", ts: today, stopReason: "error", errorMessage: "rate limited <b>" }),
      ],
      "mac",
      [makeSession({ sessionId: "s1", title: "Fix <script>" })],
    ),
  );
  app = createApp({
    db,
    secret: SECRET,
    baseUrl: "http://localhost:3000",
    allowedAid: "aid-owner",
    oidc: async () => {
      throw new Error("unused");
    },
  });
  cookie = `${await sessionCookie(SECRET, "aid-owner")}; tz=Asia%2FShanghai`;
});

const get = (path: string) => app.request(path, { headers: { cookie } });

describe("pages", () => {
  test("overview shows totals", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Total tokens");
    expect(html).toContain("2,100");
    expect(html).toContain("$0.0080");
  });
  test("inline script is not entity-escaped", async () => {
    const html = await (await get("/")).text();
    expect(html).toContain("(c) => c ===");
    expect(html).not.toContain("=&gt;");
  });
  test("analytics groups by the requested dimension", async () => {
    const html = await (await get("/analytics?dim=device")).text();
    expect(html).toContain("mac");
  });
  test("analytics rejects an unknown dimension by falling back to model", async () => {
    const html = await (await get("/analytics?dim=bogus")).text();
    expect(html).toContain("claude-opus-5-5");
  });
  test("sessions list escapes titles", async () => {
    const html = await (await get("/sessions")).text();
    expect(html).toContain("Fix &lt;script&gt;");
    expect(html).not.toContain("Fix <script>");
  });
  test("session detail lists calls", async () => {
    const res = await get("/sessions/s1");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("rate limited &lt;b&gt;");
  });
  test("unknown session is 404", async () => {
    expect((await get("/sessions/nope")).status).toBe(404);
  });
  test("activity shows errors", async () => {
    expect(await (await get("/activity")).text()).toContain("rate limited");
  });
  test("overview JSON", async () => {
    const body = (await (await get("/api/stats/overview")).json()) as { totals: { calls: number }; daily: unknown[] };
    expect(body.totals.calls).toBe(2);
    expect(body.daily).toHaveLength(7);
  });
  test("assets are public", async () => {
    expect((await app.request("/assets/charts.js")).status).toBe(200);
    expect((await app.request("/assets/uplot.min.js")).status).toBe(200);
  });
});
