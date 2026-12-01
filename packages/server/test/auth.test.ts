import { afterAll, describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { type OidcChecks, type OidcClient, verifySession } from "../src/auth";
import { openDb } from "../src/db";
import { sessionCookie } from "./helpers";
import { tempDbPath, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

const SECRET = "k".repeat(64);

function fakeOidc(sub: string): OidcClient & { seen: { redirectUri?: string; callback?: string; checks?: OidcChecks } } {
  const seen: { redirectUri?: string; callback?: string; checks?: OidcChecks } = {};
  return {
    seen,
    async start(redirectUri) {
      seen.redirectUri = redirectUri;
      return { url: "https://passport.example/authorize?x=1", checks: { verifier: "v", state: "st", nonce: "n" } };
    },
    async finish(callbackUrl, checks) {
      seen.callback = callbackUrl.href;
      seen.checks = checks;
      return { sub };
    },
  };
}

function setup(sub: string) {
  const oidc = fakeOidc(sub);
  const app = createApp({
    db: openDb(tempDbPath()),
    secret: SECRET,
    baseUrl: "https://tally.example.com",
    allowedAid: "aid-owner",
    oidc: async () => oidc,
  });
  return { app, oidc };
}

function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

describe("auth", () => {
  test("login then callback with the allowed sub creates a session", async () => {
    const { app, oidc } = setup("aid-owner");
    const login = await app.request("/auth/login");
    expect(login.status).toBe(302);
    expect(login.headers.get("location")).toBe("https://passport.example/authorize?x=1");
    expect(oidc.seen.redirectUri).toBe("https://tally.example.com/auth/callback");

    const cb = await app.request("/auth/callback?code=c&state=st", { headers: { cookie: cookiesFrom(login) } });
    expect(cb.status).toBe(302);
    expect(cb.headers.get("location")).toBe("/");
    expect(oidc.seen.callback).toBe("https://tally.example.com/auth/callback?code=c&state=st");
    expect(oidc.seen.checks).toEqual({ verifier: "v", state: "st", nonce: "n" });

    expect(await verifySession(cookiesFrom(cb), SECRET, "aid-owner")).toBe(true);
  });

  test("callback with another sub returns 403 showing the sub", async () => {
    const { app } = setup("aid-<b>stranger</b>");
    const login = await app.request("/auth/login");
    const cb = await app.request("/auth/callback?code=c&state=st", { headers: { cookie: cookiesFrom(login) } });
    expect(cb.status).toBe(403);
    expect(await cb.text()).toContain("aid-&lt;b&gt;stranger&lt;/b&gt;");
    expect(cb.headers.getSetCookie().some((c) => c.startsWith("tally_session="))).toBe(false);
  });

  test("callback without the login cookie is rejected", async () => {
    const { app } = setup("aid-owner");
    expect((await app.request("/auth/callback?code=c&state=st")).status).toBe(400);
  });

  test("health and auth routes are the only non-ingest routes", async () => {
    const { app } = setup("aid-owner");
    expect(await (await app.request("/api/health")).json()).toEqual({ ok: true });
    expect((await app.request("/")).status).toBe(404);
  });
});

describe("verifySession", () => {
  test("accepts a valid session cookie among others", async () => {
    const cookie = await sessionCookie(SECRET, "aid-owner");
    expect(await verifySession(`tz=UTC; ${cookie}; other=1`, SECRET, "aid-owner")).toBe(true);
  });

  test("refuses expired, foreign-secret, wrong-sub and missing cookies", async () => {
    expect(await verifySession(await sessionCookie(SECRET, "aid-owner", Date.now() - 1000), SECRET, "aid-owner")).toBe(false);
    expect(await verifySession(await sessionCookie("x".repeat(64), "aid-owner"), SECRET, "aid-owner")).toBe(false);
    expect(await verifySession(await sessionCookie(SECRET, "aid-other"), SECRET, "aid-owner")).toBe(false);
    expect(await verifySession("tz=UTC", SECRET, "aid-owner")).toBe(false);
    expect(await verifySession(null, SECRET, "aid-owner")).toBe(false);
    expect(await verifySession("tally_session=aid-owner|9999999999999", SECRET, "aid-owner")).toBe(false);
  });
});
