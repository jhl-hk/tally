import type { Database } from "bun:sqlite";
import { type IngestBatch, type IngestResult, isCallRecord, isSessionRecord } from "@tally/shared";
import { upsertDevice } from "./devices";

export function ingestBatch(db: Database, batch: IngestBatch, now = new Date()): IngestResult {
  const nowIso = now.toISOString();
  return db.transaction(() => {
    const deviceId = upsertDevice(db, batch, nowIso);
    let accepted = 0;
    let duplicates = 0;
    let rejected = 0;

    const insertSession = db.query(
      `INSERT INTO sessions (session_id, device_id, parent_session_id, project, title, started_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         title = excluded.title,
         parent_session_id = COALESCE(sessions.parent_session_id, excluded.parent_session_id)`,
    );
    for (const s of batch.sessions) {
      if (!isSessionRecord(s)) {
        rejected++;
        continue;
      }
      insertSession.run(s.sessionId, deviceId, s.parentSessionId, s.project, s.title, new Date(s.startedAt).toISOString());
    }

    const insertCall = db.query(
      `INSERT INTO calls (session_id, entry_id, device_id, ts, provider, model, api, agent_type, purpose,
         input, output, cache_read, cache_write, reasoning, total_tokens, premium_requests,
         cost_input, cost_output, cost_cache_read, cost_cache_write, cost_total,
         duration_ms, ttft_ms, stop_reason, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    for (const c of batch.calls) {
      if (!isCallRecord(c)) {
        rejected++;
        continue;
      }
      const r = insertCall.run(
        c.sessionId,
        c.entryId,
        deviceId,
        new Date(c.ts).toISOString(),
        c.provider,
        c.model,
        c.api,
        c.agentType,
        c.purpose,
        c.input,
        c.output,
        c.cacheRead,
        c.cacheWrite,
        c.reasoning,
        c.totalTokens,
        c.premiumRequests,
        c.costInput,
        c.costOutput,
        c.costCacheRead,
        c.costCacheWrite,
        c.costTotal,
        c.durationMs,
        c.ttftMs,
        c.stopReason,
        c.errorMessage,
      );
      if (r.changes === 1) accepted++;
      else duplicates++;
    }
    return { accepted, duplicates, rejected };
  })();
}
