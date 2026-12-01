import { Hono } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { html } from "hono/html";
import { parseSigned } from "hono/utils/cookie";
import * as client from "openid-client";
import type { AppDeps } from "./app";

export interface OidcChecks {
  verifier: string;
  state: string;
  nonce: string;
}

export interface OidcClient {
  start(redirectUri: string): Promise<{ url: string; checks: OidcChecks }>;
  finish(callbackUrl: URL, checks: OidcChecks): Promise<{ sub: string }>;
}

export const SESSION_COOKIE = "tally_session";
export const SESSION_TTL_S = 30 * 24 * 3600;
const LOGIN_COOKIE = "tally_login";

export function lazyOidcClient(issuer: string, clientId: string, clientSecret: string): () => Promise<OidcClient> {
  let pending: Promise<OidcClient> | null = null;
  const build = async (): Promise<OidcClient> => {
    const config = await client.discovery(new URL(issuer), clientId, clientSecret);
    return {
      async start(redirectUri) {
        const verifier = client.randomPKCECodeVerifier();
        const state = client.randomState();
        const nonce = client.randomNonce();
        const url = client.buildAuthorizationUrl(config, {
          redirect_uri: redirectUri,
          scope: "openid",
          code_challenge: await client.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
          state,
          nonce,
        });
        return { url: url.href, checks: { verifier, state, nonce } };
      },
      async finish(callbackUrl, checks) {
        const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
          pkceCodeVerifier: checks.verifier,
          expectedState: checks.state,
          expectedNonce: checks.nonce,
        });
        const sub = tokens.claims()?.sub;
        if (!sub) throw new Error("ID token has no sub");
        return { sub };
      },
    };
  };
  return () => {
    pending ??= build().catch((err) => {
      pending = null;
      throw err;
    });
    return pending;
  };
}

function isSecure(baseUrl: string): boolean {
  return baseUrl.startsWith("https://");
}

function forbidden(sub: string) {
  return html`<!doctype html>
<html lang="en">
  <body>
    <h1>Not allowed</h1>
    <p>Signed in as <code>${sub}</code>. This account cannot use this tally instance.</p>
    <p>If this is your account, set TALLY_ALLOWED_AID to this value and restart.</p>
  </body>
</html>`;
}

export function authRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const secure = isSecure(deps.baseUrl);

  app.get("/auth/login", async (c) => {
    const oidc = await deps.oidc();
    const { url, checks } = await oidc.start(new URL("/auth/callback", deps.baseUrl).href);
    await setSignedCookie(c, LOGIN_COOKIE, JSON.stringify(checks), deps.secret, {
      path: "/auth",
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: 600,
    });
    return c.redirect(url);
  });

  app.get("/auth/callback", async (c) => {
    const raw = await getSignedCookie(c, deps.secret, LOGIN_COOKIE);
    deleteCookie(c, LOGIN_COOKIE, { path: "/auth" });
    if (typeof raw !== "string") return c.text("Login expired. Start again at /auth/login.", 400);
    const checks = JSON.parse(raw) as OidcChecks;
    const callbackUrl = new URL(`/auth/callback${new URL(c.req.url).search}`, deps.baseUrl);
    let sub: string;
    try {
      ({ sub } = await (await deps.oidc()).finish(callbackUrl, checks));
    } catch {
      return c.text("Login failed. Start again at /auth/login.", 400);
    }
    if (sub !== deps.allowedAid) return c.html(forbidden(sub), 403);
    await setSignedCookie(c, SESSION_COOKIE, `${sub}|${Date.now() + SESSION_TTL_S * 1000}`, deps.secret, {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: SESSION_TTL_S,
    });
    return c.redirect("/");
  });

  app.post("/auth/logout", (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.redirect("/auth/login");
  });

  return app;
}

/** True when the request's signed session cookie belongs to `allowedAid` and has not expired. */
export async function verifySession(cookieHeader: string | null, secret: string, allowedAid: string): Promise<boolean> {
  if (!cookieHeader) return false;
  const value = (await parseSigned(cookieHeader, secret, SESSION_COOKIE))[SESSION_COOKIE];
  const [sub, exp] = typeof value === "string" ? value.split("|") : [];
  return sub === allowedAid && Number(exp) > Date.now();
}
