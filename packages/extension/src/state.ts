import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";

export interface FileState {
  offset: number;
  sessionId?: string;
  title?: string;
  skip?: boolean;
  size?: number;
  mtimeMs?: number;
}

export interface SyncState {
  version: 1;
  files: Record<string, FileState>;
  /** Last runtime.version seen, so runs without new entries still report it. */
  ompVersion?: string;
}

export const LOCK_STALE_MS = 10 * 60_000;

export function loadState(path: string): SyncState {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as SyncState;
    if (parsed?.version === 1 && typeof parsed.files === "object" && parsed.files !== null) return parsed;
  } catch {
    // missing or corrupt: start over; the server dedups re-uploads
  }
  return { version: 1, files: {} };
}

export function saveState(path: string, state: SyncState): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state));
  renameSync(tmp, path);
}

/** False only when the pid in the lock file is certainly gone (e.g. omp exited mid-sync). */
function holderAlive(path: string): boolean {
  const pid = Number(readFileSync(path, "utf8"));
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export function acquireLock(
  path: string,
  staleMs: number,
  now: () => number = Date.now,
): { release(): void; touch(): void } | null {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx");
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return {
        release: () => {
          try {
            unlinkSync(path);
          } catch {
            // already gone
          }
        },
        touch: () => {
          const t = now() / 1000;
          try {
            utimesSync(path, t, t);
          } catch {
            // lock removed by a stale takeover; next run recovers
          }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") return null;
      try {
        if (now() - statSync(path).mtimeMs < staleMs && holderAlive(path)) return null;
        unlinkSync(path);
      } catch {
        return null;
      }
    }
  }
  return null;
}
