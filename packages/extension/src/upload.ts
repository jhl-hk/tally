import { type CallRecord, type IngestBatch, type IngestResult, MAX_CALLS_PER_BATCH, type SessionRecord } from "@tally/shared";
import type { FileScan } from "./scan";

export interface PlannedBatch {
  sessions: SessionRecord[];
  calls: CallRecord[];
  completes: FileScan[];
}

export type UploadError = "unauthorized" | "network" | "server";

export function planBatches(scans: FileScan[], max = MAX_CALLS_PER_BATCH): PlannedBatch[] {
  const batches: PlannedBatch[] = [];
  let cur: PlannedBatch = { sessions: [], calls: [], completes: [] };
  const flush = () => {
    if (cur.sessions.length || cur.calls.length || cur.completes.length) batches.push(cur);
    cur = { sessions: [], calls: [], completes: [] };
  };
  for (const scan of scans) {
    let i = 0;
    for (;;) {
      if (cur.calls.length >= max) flush();
      if (scan.session && !cur.sessions.some((s) => s.sessionId === scan.session?.sessionId)) {
        cur.sessions.push(scan.session);
      }
      const part = scan.calls.slice(i, i + (max - cur.calls.length));
      cur.calls.push(...part);
      i += part.length;
      if (i >= scan.calls.length) break;
    }
    cur.completes.push(scan);
  }
  flush();
  return batches;
}

export async function postBatch(
  url: string,
  token: string,
  batch: IngestBatch,
  fetchFn: typeof fetch,
): Promise<{ ok: true; result: IngestResult } | { ok: false; error: UploadError; status?: number }> {
  let res: Response;
  try {
    res = await fetchFn(new URL("/api/ingest", url), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, error: "network" };
  }
  if (res.status === 401) return { ok: false, error: "unauthorized", status: 401 };
  if (!res.ok) return { ok: false, error: "server", status: res.status };
  try {
    return { ok: true, result: (await res.json()) as IngestResult };
  } catch {
    return { ok: false, error: "server", status: res.status };
  }
}
