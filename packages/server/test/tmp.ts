import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../../.temp");

export function tempDbPath(): string {
  mkdirSync(ROOT, { recursive: true });
  return join(mkdtempSync(join(ROOT, "srv-test-")), "tally.db");
}
