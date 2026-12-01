import { createApp } from "./app";
import { lazyOidcClient } from "./auth";
import { getSessionSecret, openDb } from "./db";

const REQUIRED = ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "TALLY_BASE_URL", "TALLY_ALLOWED_AID"] as const;

const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`tally: missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
const env = Object.fromEntries(REQUIRED.map((k) => [k, process.env[k] as string])) as Record<(typeof REQUIRED)[number], string>;

const db = openDb(process.argv[2] ?? "/data/tally.db");
const app = createApp({
  db,
  secret: getSessionSecret(db),
  baseUrl: env.TALLY_BASE_URL,
  allowedAid: env.TALLY_ALLOWED_AID,
  oidc: lazyOidcClient(env.OIDC_ISSUER, env.OIDC_CLIENT_ID, env.OIDC_CLIENT_SECRET),
});

const server = Bun.serve({ port: 3000, fetch: app.fetch });
console.log(`tally listening on ${server.url}`);
