import { describe, expect, test } from "bun:test";
import { type CallRecord, isBatchEnvelope, isCallRecord, isSessionRecord, MAX_CALLS_PER_BATCH } from "./protocol";

const call: CallRecord = {
  sessionId: "01a22fea-b890-75a6-8568-c468ada7f159",
  entryId: "85cc8607",
  ts: "2026-12-01T04:44:23.159Z",
  provider: "anthropic",
  model: "claude-opus-5-5",
  api: "anthropic-messages",
  agentType: "main",
  purpose: "chat",
  input: 4,
  output: 553,
  cacheRead: 25868,
  cacheWrite: 19937,
  reasoning: 0,
  totalTokens: 46362,
  premiumRequests: 0,
  costInput: 0.000016,
  costOutput: 0.01106,
  costCacheRead: 0.0051736,
  costCacheWrite: 0.159496,
  costTotal: 0.1757456,
  durationMs: 6754,
  ttftMs: 2036,
  stopReason: "toolUse",
  errorMessage: null,
};

describe("isCallRecord", () => {
  test("accepts a complete record", () => {
    expect(isCallRecord(call)).toBe(true);
  });
  test("rejects negative tokens", () => {
    expect(isCallRecord({ ...call, input: -1 })).toBe(false);
  });
  test("rejects fractional tokens", () => {
    expect(isCallRecord({ ...call, output: 1.5 })).toBe(false);
  });
  test("rejects an unknown agent type", () => {
    expect(isCallRecord({ ...call, agentType: "other" })).toBe(false);
  });
  test("rejects an unparseable timestamp", () => {
    expect(isCallRecord({ ...call, ts: "yesterday" })).toBe(false);
  });
  test("accepts null duration and ttft", () => {
    expect(isCallRecord({ ...call, durationMs: null, ttftMs: null })).toBe(true);
  });
  test("accepts fractional premium requests", () => {
    expect(isCallRecord({ ...call, premiumRequests: 0.33 })).toBe(true);
  });
});

describe("isSessionRecord", () => {
  const session = {
    sessionId: "s1",
    parentSessionId: null,
    project: "/work/proj",
    title: "",
    startedAt: "2026-12-01T04:44:01.552Z",
  };
  test("accepts empty title", () => {
    expect(isSessionRecord(session)).toBe(true);
  });
  test("rejects missing sessionId", () => {
    expect(isSessionRecord({ ...session, sessionId: "" })).toBe(false);
  });
});

describe("isBatchEnvelope", () => {
  const batch = { hostname: "mac", ompVersion: "19.1.0", extensionVersion: "27.0.0", sessions: [], calls: [call] };
  test("accepts a valid envelope", () => {
    expect(isBatchEnvelope(batch)).toBe(true);
  });
  test("rejects more than the batch limit", () => {
    expect(isBatchEnvelope({ ...batch, calls: Array(MAX_CALLS_PER_BATCH + 1).fill(call) })).toBe(false);
  });
  test("rejects empty hostname", () => {
    expect(isBatchEnvelope({ ...batch, hostname: "" })).toBe(false);
  });
});
