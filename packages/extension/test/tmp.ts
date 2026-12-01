import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../../.temp");
const created: string[] = [];

/** Removes every dir created so far. Register with `afterAll(removeTempDirs)` in each test file. */
export function removeTempDirs(): void {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function tempDir(): string {
  mkdirSync(ROOT, { recursive: true });
  const dir = mkdtempSync(join(ROOT, "ext-test-"));
  created.push(dir);
  return dir;
}
