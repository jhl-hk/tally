import type { Database } from "bun:sqlite";
import { createApp, type TallyApp } from "@tally/server/app";
import { lazyOidcClient } from "@tally/server/auth";
import { getSessionSecret, openDb } from "@tally/server/db";

const REQUIRED = ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "TALLY_BASE_URL", "TALLY_ALLOWED_AID"] as const;

export interface Runtime {
  db: Database;
  secret: string;
  baseUrl: string;
  allowedAid: string;
  hono: TallyApp;
}

function build(): Runtime {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length > 0) throw new Error(`tally: missing environment variables: ${missing.join(", ")}`);
  const env = Object.fromEntries(REQUIRED.map((k) => [k, process.env[k] as string])) as Record<(typeof REQUIRED)[number], string>;
  const db = openDb(process.env.TALLY_DB_PATH || "/data/tally.db");
  const secret = getSessionSecret(db);
  const deps = {
    db,
    secret,
    baseUrl: env.TALLY_BASE_URL,
    allowedAid: env.TALLY_ALLOWED_AID,
    oidc: lazyOidcClient(env.OIDC_ISSUER, env.OIDC_CLIENT_ID, env.OIDC_CLIENT_SECRET),
  };
  return { db, secret, baseUrl: deps.baseUrl, allowedAid: deps.allowedAid, hono: createApp(deps) };
}

/** Process-wide singleton, built on first import. */
export const runtime: Runtime = build();
