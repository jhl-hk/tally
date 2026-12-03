import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { getSessionSecret, openDb } from "@tally/server/db";
import { ingestBatch } from "../../server/src/ingest";
import { makeBatch, makeCall, makeSession, sessionCookie } from "../../server/test/helpers";

const WEB = join(import.meta.dir, "..");
const AID = "aid-owner";
const TITLE = "<script>alert(1)</script>";
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
/** Around now, where the main seed lives (no `tz` cookie, so UTC). */
const ALL = `range=custom&from=${day(-2)}&to=${day(1)}`;
/** One past day holding PAGED_ROWS calls, each in its own session: one more than a page. */
const PAGED = "range=custom&from=2019-06-01&to=2019-06-01";
const PAGED_ROWS = 101;
const EMPTY = "range=custom&from=2018-01-01&to=2018-01-31";

let dir: string;
let server: Subprocess;
let base: string;
let cookie: string;

function get(path: string, auth = true): Promise<Response> {
  return fetch(base + path, { redirect: "manual", headers: auth ? { cookie } : {} });
}

function post(path: string, fields: Record<string, string>, auth = true): Promise<Response> {
  return fetch(base + path, { method: "POST", redirect: "manual", headers: auth ? { cookie } : {}, body: new URLSearchParams(fields) });
}

function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port as number;
  probe.stop(true);
  return port;
}

/** Polls the child process: it exposes no readiness signal other than answering HTTP. */
async function waitReady(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {}
    await Bun.sleep(100);
  }
  throw new Error("server did not start");
}

/** Body of the last table on the page: the data table (a chart's screen-reader table comes before it). */
const tbody = (html: string) => html.split("<tbody").at(-1) ?? "";
const rowCount = (html: string) => tbody(html).split("<tr").length - 1;

beforeAll(async () => {
  const build = Bun.spawnSync(["bunx", "--bun", "astro", "build"], { cwd: WEB, stdout: "ignore", stderr: "pipe" });
  if (build.exitCode !== 0) throw new Error(`astro build failed: ${build.stderr.toString()}`);

  const root = join(WEB, "../../.temp");
  mkdirSync(root, { recursive: true });
  dir = mkdtempSync(join(root, "web-test-"));
  const dbPath = join(dir, "tally.db");
  const db = openDb(dbPath);
  const ts = new Date(Date.now() - 3_600_000).toISOString();
  ingestBatch(
    db,
    makeBatch(
      [
        makeCall({ sessionId: "s1", entryId: "e1", ts }),
        makeCall({ sessionId: "s1", entryId: "e4", ts, stopReason: "error", errorMessage: "rate limited by upstream" }),
        makeCall({ sessionId: "s2", entryId: "e2", ts, model: "gpt-x" }),
      ],
      "mac",
      [makeSession({ sessionId: "s1", startedAt: ts }), makeSession({ sessionId: "s2", startedAt: ts, title: TITLE })],
    ),
  );
  ingestBatch(
    db,
    makeBatch(
      ["e3", "e5", "e6"].map((entryId) => makeCall({ sessionId: "s3", entryId, ts, model: "cheap-model", costTotal: 0.0001 })),
      "linux",
    ),
  );
  const paged = Array.from({ length: PAGED_ROWS }, (_, i) => {
    const id = `p${String(i).padStart(3, "0")}`;
    return { id, ts: new Date(Date.UTC(2019, 5, 1, 0, i)).toISOString() };
  });
  ingestBatch(
    db,
    makeBatch(
      paged.map(({ id, ts }) => makeCall({ sessionId: id, entryId: id, ts })),
      "old-box",
      paged.map(({ id, ts }) => makeSession({ sessionId: id, startedAt: ts, title: id })),
    ),
  );
  cookie = await sessionCookie(getSessionSecret(db), AID);
  db.close();

  const port = freePort();
  base = `http://127.0.0.1:${port}`;
  server = Bun.spawn(["bun", "start.ts"], {
    cwd: WEB,
    stdout: "ignore",
    stderr: "inherit",
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      TALLY_DB_PATH: dbPath,
      OIDC_ISSUER: "https://issuer.invalid",
      OIDC_CLIENT_ID: "client",
      OIDC_CLIENT_SECRET: "secret",
      TALLY_BASE_URL: base,
      TALLY_ALLOWED_AID: AID,
    },
  });
  await waitReady();
}, 180_000);

afterAll(async () => {
  server?.kill();
  await server?.exited;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("start script", () => {
  test("exits 1 with the missing variables when the environment is empty", async () => {
    const proc = Bun.spawn(["bun", "start.ts"], { cwd: WEB, stdout: "ignore", stderr: "pipe", env: { PATH: process.env.PATH ?? "" } });
    const timer = setTimeout(() => proc.kill(), 5000);
    const code = await proc.exited;
    clearTimeout(timer);
    expect(code).toBe(1);
    expect(await new Response(proc.stderr).text()).toContain(
      "tally: missing environment variables: OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, TALLY_BASE_URL, TALLY_ALLOWED_AID",
    );
  });

  test("exits 1 when the database cannot be opened", async () => {
    const proc = Bun.spawn(["bun", "start.ts"], {
      cwd: WEB,
      stdout: "ignore",
      stderr: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        OIDC_ISSUER: "https://issuer.invalid",
        OIDC_CLIENT_ID: "client",
        OIDC_CLIENT_SECRET: "secret",
        TALLY_BASE_URL: "http://127.0.0.1",
        TALLY_ALLOWED_AID: AID,
        // A path below a regular file can never be created.
        TALLY_DB_PATH: join(WEB, "package.json", "tally.db"),
      },
    });
    const timer = setTimeout(() => proc.kill(), 5000);
    const code = await proc.exited;
    clearTimeout(timer);
    expect(code).toBe(1);
    expect(await new Response(proc.stderr).text()).toContain("tally: cannot open database");
  });
});

describe("middleware", () => {
  test("redirects unauthenticated page requests to login", async () => {
    for (const path of ["/", "/analytics", "/activity", "/sessions", "/sessions/s1", "/devices"]) {
      const res = await get(path, false);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/auth/login");
    }
  });

  test("redirects an unauthenticated form post to login", async () => {
    const res = await post("/devices", { intent: "create-token", name: "x" }, false);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/auth/login");
  });

  test("rejects a cookie for another account", async () => {
    const db = openDb(join(dir, "tally.db"));
    const other = await sessionCookie(getSessionSecret(db), "someone-else");
    db.close();
    const res = await fetch(`${base}/`, { redirect: "manual", headers: { cookie: other } });
    expect(res.status).toBe(302);
  });

  test("lets /api/ and /auth/ through", async () => {
    expect((await get("/api/health", false)).status).toBe(200);
    expect((await get("/api/ingest", false)).status).not.toBe(302);
    const logout = await fetch(`${base}/auth/logout`, { method: "POST", redirect: "manual" });
    expect(logout.status).toBe(302);
    expect(logout.headers.get("location")).toBe("/auth/login");
  });
});

describe("pages", () => {
  test("overview shows the seeded totals", async () => {
    const res = await get(`/?${ALL}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Total tokens");
    expect(html).toContain("6,300");
    expect(html).toContain("$0.0123");
  });

  test("analytics shows the requested dimension", async () => {
    const html = await (await get(`/analytics?${ALL}&dim=device`)).text();
    expect(html).toContain("Analytics");
    expect(tbody(html)).toContain("linux");
  });

  test("analytics falls back to model for an unknown dimension", async () => {
    const body = tbody(await (await get(`/analytics?${ALL}&dim=bogus`)).text());
    expect(body).toContain("claude-opus-5-5");
    expect(body).toContain("cheap-model");
  });

  test("analytics sorts rows", async () => {
    const first = async (q: string) => {
      const body = tbody(await (await get(`/analytics?${ALL}&dim=model${q}`)).text());
      return body.indexOf("cheap-model") < body.indexOf("claude-opus-5-5") ? "cheap" : "claude";
    };
    expect(await first("")).toBe("claude");
    expect(await first("&sort=calls")).toBe("cheap");
    expect(await first("&sort=calls&dir=asc")).toBe("claude");
    expect(await first("&sort=bogus")).toBe("claude");
  });

  test("activity shows a seeded error", async () => {
    const html = await (await get(`/activity?${ALL}`)).text();
    expect(html).toContain("Activity");
    expect(html).toContain("rate limited by upstream");
  });

  test("sessions lists seeded sessions", async () => {
    const html = await (await get(`/sessions?${ALL}`)).text();
    expect(html).toContain("Sessions");
    expect(html).toContain("Alpha work");
  });

  test("session detail lists its calls", async () => {
    const res = await get("/sessions/s1");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Alpha work");
    expect(html).toContain("rate limited by upstream");
  });

  test("unknown session is 404", async () => {
    const res = await get("/sessions/nope");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Session not found");
  });

  test("devices lists seeded devices", async () => {
    const html = await (await get("/devices")).text();
    expect(html).toContain("Ingest tokens");
    expect(html).toContain("linux");
    expect(html).toContain("mac");
  });

  test("escapes session titles", async () => {
    for (const path of [`/sessions?${ALL}`, "/sessions/s2"]) {
      const html = await (await get(path)).text();
      expect(html).not.toContain(TITLE);
      expect(html).toContain("&lt;script&gt;");
    }
  });

  test("activity pages through calls", async () => {
    const first = await (await get(`/activity?${PAGED}`)).text();
    expect(rowCount(first)).toBe(PAGED_ROWS - 1);
    expect(first).toMatch(/href="[^"]*page=2[^"]*" rel="next"/);
    expect(first).not.toContain('rel="prev"');

    const second = await (await get(`/activity?${PAGED}&page=2`)).text();
    expect(rowCount(second)).toBe(1);
    expect(second).toContain('rel="prev"');
    expect(second).not.toContain('rel="next"');

    expect(await (await get(`/activity?${PAGED}&page=99`)).text()).toContain("No more calls");
  });

  test("sessions pages through sessions, newest first", async () => {
    const first = await (await get(`/sessions?${PAGED}`)).text();
    expect(rowCount(first)).toBe(PAGED_ROWS - 1);
    expect(tbody(first)).toContain("/sessions/p100");
    expect(tbody(first)).not.toContain("/sessions/p000");
    expect(first).toContain('rel="next"');

    const second = await (await get(`/sessions?${PAGED}&page=2`)).text();
    expect(rowCount(second)).toBe(1);
    expect(tbody(second)).toContain("/sessions/p000");
    expect(second).toContain('rel="prev"');
    expect(second).not.toContain('rel="next"');
  });

  test("a range without calls shows the empty state", async () => {
    for (const path of ["/activity", "/sessions"]) {
      const html = await (await get(`${path}?${EMPTY}`)).text();
      expect(html).toContain("No data for this range");
      expect(html).not.toContain("<tbody");
    }
  });

  test("device and model filters narrow the calls", async () => {
    const linux = (await (await get(`/activity?${ALL}`)).text()).match(/<option value="(\d+)"[^>]*>\s*linux\s*<\/option>/)?.[1];
    expect(linux).toBeDefined();
    const byDevice = tbody(await (await get(`/activity?${ALL}&device=${linux}`)).text());
    expect(byDevice).toContain("cheap-model");
    expect(byDevice).not.toContain("gpt-x");
    expect(byDevice).not.toContain("claude-opus-5-5");

    const byModel = tbody(await (await get(`/activity?${ALL}&model=gpt-x`)).text());
    expect(byModel).toContain("gpt-x");
    expect(byModel).not.toContain("cheap-model");
    expect(byModel).not.toContain("claude-opus-5-5");
  });

  test("a known notice shows a toast", async () => {
    expect(await (await get("/devices?notice=device-renamed")).text()).toContain('data-message="Device renamed"');
    expect(await (await get("/devices?notice=bogus")).text()).not.toContain("data-message=");
  });
});

describe("devices forms", () => {
  const deviceIds = async () =>
    [...(await (await get("/devices")).text()).matchAll(/value="rename"\s*\/?>\s*<input type="hidden" name="id" value="(\d+)"/g)].map(
      (m) => m[1] as string,
    );

  test("rename", async () => {
    const [id] = await deviceIds();
    expect(id).toBeDefined();
    expect((await post("/devices", { intent: "rename", id: id as string, label: "Laptop" })).status).toBe(303);
    expect(await (await get("/devices")).text()).toContain('value="Laptop"');
  });

  test("created token ingests until revoked", async () => {
    const created = await post("/devices", { intent: "create-token", name: "ci-token" });
    expect(created.status).toBe(200);
    const token = (await created.text()).match(/tly_[A-Za-z0-9_-]+/)?.[0];
    expect(token).toBeDefined();

    const ingest = () =>
      fetch(`${base}/api/ingest`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(makeBatch([makeCall({ sessionId: "s9", entryId: "z" })], "ci-box")),
      });
    expect((await ingest()).status).toBe(200);

    const tokenId = (await (await get("/devices")).text()).match(/value="revoke-token"\s*\/?>\s*<input type="hidden" name="id" value="(\d+)"/)?.[1];
    expect(tokenId).toBeDefined();
    expect((await post("/devices", { intent: "revoke-token", id: tokenId as string })).status).toBe(303);
    expect((await ingest()).status).toBe(401);
  });

  test("merge", async () => {
    const ids = await deviceIds();
    expect(ids.length).toBeGreaterThanOrEqual(2);
    const [a, b] = ids as [string, string];
    const self = await post("/devices", { intent: "merge", id: a, target: a });
    expect(self.status).toBe(400);
    expect(await self.text()).toContain("Merge failed: cannot merge a device into itself");
    expect((await post("/devices", { intent: "merge", id: b, target: a })).status).toBe(303);
    expect(await deviceIds()).toHaveLength(ids.length - 1);
  });

  test("rejects invalid forms", async () => {
    expect((await post("/devices", { intent: "create-token", name: " " })).status).toBe(400);
    expect((await post("/devices", { intent: "bogus" })).status).toBe(400);
  });
});
