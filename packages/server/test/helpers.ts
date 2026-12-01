import { Hono } from "hono";
import { setSignedCookie } from "hono/cookie";
import type { CallRecord, IngestBatch, SessionRecord } from "@tally/shared";

export function makeCall(overrides: Partial<CallRecord> = {}): CallRecord {
  return {
    sessionId: "s1",
    entryId: "e1",
    ts: "2026-12-01T04:00:00.000Z",
    provider: "anthropic",
    model: "claude-opus-5-5",
    api: "anthropic-messages",
    agentType: "main",
    purpose: "chat",
    input: 100,
    output: 50,
    cacheRead: 800,
    cacheWrite: 100,
    reasoning: 0,
    totalTokens: 1050,
    premiumRequests: 0,
    costInput: 0.001,
    costOutput: 0.002,
    costCacheRead: 0.0004,
    costCacheWrite: 0.0006,
    costTotal: 0.004,
    durationMs: 2000,
    ttftMs: 500,
    stopReason: "stop",
    errorMessage: null,
    ...overrides,
  };
}

export function makeSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    sessionId: "s1",
    parentSessionId: null,
    project: "/work/alpha",
    title: "Alpha work",
    startedAt: "2026-12-01T03:59:00.000Z",
    ...overrides,
  };
}

export function makeBatch(calls: CallRecord[], hostname = "mac", sessions?: SessionRecord[]): IngestBatch {
  const ids = [...new Set(calls.map((c) => c.sessionId))];
  return {
    hostname,
    ompVersion: "19.1.0",
    extensionVersion: "27.0.0",
    sessions: sessions ?? ids.map((sessionId) => makeSession({ sessionId })),
    calls,
  };
}

export async function sessionCookie(secret: string, sub: string, expiresAt = Date.now() + 3_600_000): Promise<string> {
  const app = new Hono();
  app.get("/", async (c) => {
    await setSignedCookie(c, "tally_session", `${sub}|${expiresAt}`, secret, { path: "/" });
    return c.text("ok");
  });
  const res = await app.request("/");
  return (res.headers.get("set-cookie") ?? "").split(";")[0] as string;
}