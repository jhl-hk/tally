import { existsSync } from "node:fs";
import { parseHead, readHead } from "./parse";
import { type FileScan, listSessionFiles, scanFile } from "./scan";
import { acquireLock, LOCK_STALE_MS, loadState, saveState, type SyncState } from "./state";
import { planBatches, postBatch, type UploadError } from "./upload";

export interface SyncDeps {
  sessionsDir: string;
  statePath: string;
  lockPath: string;
  url: string;
  token: string;
  hashProject: boolean;
  hostname: string;
  ompVersion: string;
  extensionVersion: string;
  fetch: typeof fetch;
}

export interface SyncResult {
  accepted: number;
  duplicates: number;
  rejected: number;
  badLines: number;
  pendingFiles: number;
  error?: UploadError | "locked";
  status?: number;
}

const YIELD_EVERY = 50;

function sessionIdResolver(state: SyncState): (path: string) => string | null {
  return (path) => {
    const known = state.files[path]?.sessionId;
    if (known) return known;
    if (!existsSync(path)) return path.includes("/") || path.endsWith(".jsonl") ? null : path;
    try {
      const head = parseHead(readHead(path));
      return typeof head === "object" ? head.sessionId : null;
    } catch {
      return null;
    }
  };
}

export async function runSync(d: SyncDeps): Promise<SyncResult> {
  const result: SyncResult = { accepted: 0, duplicates: 0, rejected: 0, badLines: 0, pendingFiles: 0 };
  const lock = acquireLock(d.lockPath, LOCK_STALE_MS);
  if (!lock) return { ...result, error: "locked" };
  try {
    const state = loadState(d.statePath);
    const resolveSessionId = sessionIdResolver(state);
    const pending: FileScan[] = [];
    let ompVersion = state.ompVersion ?? d.ompVersion;

    const files = listSessionFiles(d.sessionsDir);
    const present = new Set(files);
    for (const path of Object.keys(state.files)) if (!present.has(path)) delete state.files[path];
    for (const [i, path] of files.entries()) {
      if (i > 0 && i % YIELD_EVERY === 0) await Bun.sleep(0);
      let scan: FileScan | null;
      try {
        scan = scanFile(path, state.files[path], { hashProject: d.hashProject, resolveSessionId });
      } catch {
        continue; // file vanished or unreadable; retry next run
      }
      if (!scan) continue;
      if (scan.ompVersion) ompVersion = state.ompVersion = scan.ompVersion;
      result.badLines += scan.badLines;
      if (scan.state.skip || (!scan.session && scan.calls.length === 0)) {
        state.files[path] = scan.state;
      } else {
        pending.push(scan);
      }
    }
    saveState(d.statePath, state);

    let done = 0;
    const batches = planBatches(pending);
    // heartbeat: an empty batch still updates the device's last sync time
    if (batches.length === 0) batches.push({ sessions: [], calls: [], completes: [] });
    for (const batch of batches) {
      const r = await postBatch(
        d.url,
        d.token,
        {
          hostname: d.hostname,
          ompVersion,
          extensionVersion: d.extensionVersion,
          sessions: batch.sessions,
          calls: batch.calls,
        },
        d.fetch,
      );
      if (!r.ok) {
        result.error = r.error;
        if (r.status !== undefined) result.status = r.status;
        break;
      }
      result.accepted += r.result.accepted;
      result.duplicates += r.result.duplicates;
      result.rejected += r.result.rejected;
      for (const scan of batch.completes) state.files[scan.path] = scan.state;
      done += batch.completes.length;
      saveState(d.statePath, state);
      lock.touch();
    }
    result.pendingFiles = pending.length - done;
    return result;
  } finally {
    lock.release();
  }
}
