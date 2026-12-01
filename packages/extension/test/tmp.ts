import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../../.temp");

export function tempDir(): string {
  mkdirSync(ROOT, { recursive: true });
  return mkdtempSync(join(ROOT, "ext-test-"));
}
