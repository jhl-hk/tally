import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { openDb } from "../src/db";
import { ingestBatch } from "../src/ingest";
import { makeBatch, makeCall, makeSession, sessionCookie } from "./helpers";
import { tempDbPath, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

const OLD = "2020-01-01T00:00:00.000Z";
const ALL = "range=custom&from=2020-01-01&to=2099-12-31";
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
        ...["c", "d", "e"].map((entryId) => makeCall({ sessionId: "s1", entryId, ts: OLD, model: "cheap-model", costTotal: 0.0001 })),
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
  test("analytics sorts rows by the requested column", async () => {
    const order = async (q: string) => {
      const body = (await (await get(`/analytics?${ALL}&dim=model${q}`)).text()).split("<tbody>")[1] ?? "";
      return body.indexOf("cheap-model") < body.indexOf("claude-opus-5-5") ? "cheap" : "claude";
    };
    expect(await order("")).toBe("claude");
    expect(await order("&sort=calls")).toBe("cheap");
    expect(await order("&sort=calls&dir=asc")).toBe("claude");
    expect(await order("&sort=bogus")).toBe("claude");
  });
  test("analytics headers link to sorts and mark the current one", async () => {
    const html = await (await get(`/analytics?${ALL}&dim=model&sort=calls`)).text();
    expect(html).toContain("sort=input");
    expect(html).toMatch(/<th[^>]*class="[^"]*sorted[^"]*"[^>]*><a[^>]*sort=calls[^>]*>Calls/);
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
  test("tables scroll horizontally and text headers align left", async () => {
    for (const path of ["/", "/activity", "/sessions", "/devices", "/analytics"]) {
      const html = await (await get(path)).text();
      expect({ path, bare: html.split("<table>").length - 1 }).toEqual({ path, bare: html.split('<div class="scroll"><table>').length - 1 });
    }
    const overview = await (await get("/")).text();
    expect(overview).toContain(".scroll { overflow-x: auto; }");
    expect(overview).not.toContain("grid3");
    expect(await (await get("/activity")).text()).toContain('<th class="l">Model</th>');
  });
  test("assets are public", async () => {
    expect((await app.request("/assets/charts.js")).status).toBe(200);
    expect((await app.request("/assets/uplot.min.js")).status).toBe(200);
  });
});

describe("devices", () => {
  const post = (path: string, form: Record<string, string>) =>
    app.request(path, { method: "POST", headers: { cookie }, body: new URLSearchParams(form) });

  test("lists devices", async () => {
    expect(await (await get("/devices")).text()).toContain("mac");
  });

  test("creates a token that works for ingest, then revokes it", async () => {
    const res = await post("/tokens", { name: "laptop" });
    expect(res.status).toBe(200);
    const token = (await res.text()).match(/tly_[A-Za-z0-9_-]+/)?.[0] as string;
    expect(token).toBeDefined();
    const ingest = (auth: string) =>
      app.request("/api/ingest", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: auth },
        body: JSON.stringify(makeBatch([makeCall({ sessionId: "s9", entryId: "z" })], "linux")),
      });
    expect((await ingest(`Bearer ${token}`)).status).toBe(200);

    const page = await (await get("/devices")).text();
    const id = page.match(/\/tokens\/(\d+)\/revoke/)?.[1] as string;
    expect((await post(`/tokens/${id}/revoke`, {})).status).toBe(303);
    expect((await ingest(`Bearer ${token}`)).status).toBe(401);
  });

  test("rename and merge", async () => {
    const page = await (await get("/devices")).text();
    const ids = [...page.matchAll(/\/devices\/(\d+)\/rename/g)].map((m) => m[1] as string);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect((await post(`/devices/${ids[0]}/rename`, { label: "Renamed box" })).status).toBe(303);
    expect(await (await get("/devices")).text()).toContain("Renamed box");
    expect((await post(`/devices/${ids[0]}/merge`, { target: ids[0] as string })).status).toBe(400);
    expect((await post(`/devices/${ids[1]}/merge`, { target: ids[0] as string })).status).toBe(303);
  });

  test("forms require a session", async () => {
    const res = await app.request("/tokens", { method: "POST", body: new URLSearchParams({ name: "x" }) });
    expect(res.status).toBe(302);
  });
});
