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

let dir: string;
let server: Subprocess;
let base: string;
let cookie: string;

function get(path: string, auth = true): Promise<Response> {
  return fetch(base + path, { redirect: "manual", headers: auth ? { cookie } : {} });
}

function post(path: string, fields: Record<string, string>): Promise<Response> {
  return fetch(base + path, { method: "POST", redirect: "manual", headers: { cookie }, body: new URLSearchParams(fields) });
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
      [makeCall({ sessionId: "s1", entryId: "e1", ts }), makeCall({ sessionId: "s2", entryId: "e2", ts, model: "gpt-x" })],
      "mac",
      [makeSession({ sessionId: "s1", startedAt: ts }), makeSession({ sessionId: "s2", startedAt: ts, title: TITLE })],
    ),
  );
  ingestBatch(db, makeBatch([makeCall({ sessionId: "s3", entryId: "e3", ts })], "linux"));
  cookie = await sessionCookie(getSessionSecret(db), AID);
  db.close();

  const port = 20000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  server = Bun.spawn(["bun", "dist/server/entry.mjs"], {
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

describe("middleware", () => {
  test("redirects unauthenticated page requests to login", async () => {
    for (const path of ["/", "/analytics", "/sessions", "/devices"]) {
      const res = await get(path, false);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/auth/login");
    }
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
  const pages: [string, string][] = [
    ["/", "Overview"],
    ["/analytics", "Analytics"],
    ["/activity", "Activity"],
    ["/sessions", "Sessions"],
    ["/sessions/s1", "Alpha work"],
    ["/devices", "linux"],
  ];
  for (const [path, text] of pages) {
    test(`${path} renders`, async () => {
      const res = await get(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(text);
    });
  }

  test("unknown session renders not found", async () => {
    expect(await (await get("/sessions/nope")).text()).toContain("Session not found");
  });

  test("escapes session titles", async () => {
    for (const path of ["/sessions", "/sessions/s2"]) {
      const html = await (await get(path)).text();
      expect(html).not.toContain(TITLE);
      expect(html).toContain("&lt;script&gt;");
    }
  });
});

describe("devices forms", () => {
  test("rename, create token, revoke token", async () => {
    const html = await (await get("/devices")).text();
    const id = html.match(/name="intent" value="rename"\s*\/?>\s*<input type="hidden" name="id" value="(\d+)"/)?.[1];
    expect(id).toBeDefined();

    const renamed = await post("/devices", { intent: "rename", id: id as string, label: "Laptop" });
    expect(renamed.status).toBe(303);
    expect(await (await get("/devices")).text()).toContain('value="Laptop"');

    const created = await post("/devices", { intent: "create-token", name: "ci-token" });
    expect(created.status).toBe(200);
    expect(await created.text()).toContain("ci-token");

    const tokenId = (await (await get("/devices")).text()).match(/value="revoke-token"\s*\/?>\s*<input type="hidden" name="id" value="(\d+)"/)?.[1];
    expect(tokenId).toBeDefined();
    expect((await post("/devices", { intent: "revoke-token", id: tokenId as string })).status).toBe(303);

    expect((await post("/devices", { intent: "create-token", name: " " })).status).toBe(400);
    expect((await post("/devices", { intent: "bogus" })).status).toBe(400);
  });
});
