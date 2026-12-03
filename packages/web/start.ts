import { openDb, REQUIRED_ENV } from "@tally/server/db";

const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`tally: missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

const dbPath = process.env.TALLY_DB_PATH || "/data/tally.db";
try {
  openDb(dbPath).close();
} catch (e) {
  console.error(`tally: cannot open database ${dbPath}: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

// Dynamic: a static import would start the server before the checks above run.
await import(new URL("./dist/server/entry.mjs", import.meta.url).href);
