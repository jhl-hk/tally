export const MAX_CALLS_PER_BATCH = 500;

export type AgentType = "main" | "sub";

export interface SessionRecord {
  sessionId: string;
  parentSessionId: string | null;
  project: string;
  title: string;
  startedAt: string;
}

export interface CallRecord {
  sessionId: string;
  entryId: string;
  ts: string;
  provider: string;
  model: string;
  api: string;
  agentType: AgentType;
  purpose: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  totalTokens: number;
  premiumRequests: number;
  costInput: number;
  costOutput: number;
  costCacheRead: number;
  costCacheWrite: number;
  costTotal: number;
  durationMs: number | null;
  ttftMs: number | null;
  stopReason: string;
  errorMessage: string | null;
}

export interface IngestBatch {
  hostname: string;
  ompVersion: string;
  extensionVersion: string;
  sessions: SessionRecord[];
  calls: CallRecord[];
}

export interface IngestResult {
  accepted: number;
  duplicates: number;
  rejected: number;
}

const TOKEN_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "reasoning", "totalTokens"] as const;
const AMOUNT_FIELDS = [
  "premiumRequests",
  "costInput",
  "costOutput",
  "costCacheRead",
  "costCacheWrite",
  "costTotal",
] as const;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= 512;
}
function isText(v: unknown): v is string {
  return typeof v === "string" && v.length <= 4096;
}
function isAmount(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}
function isCount(v: unknown): v is number {
  return isAmount(v) && Number.isInteger(v);
}
function isTimestamp(v: unknown): v is string {
  return typeof v === "string" && !Number.isNaN(Date.parse(v));
}

export function isCallRecord(v: unknown): v is CallRecord {
  if (!isObject(v)) return false;
  return (
    isId(v.sessionId) &&
    isId(v.entryId) &&
    isTimestamp(v.ts) &&
    isId(v.provider) &&
    isId(v.model) &&
    isId(v.api) &&
    (v.agentType === "main" || v.agentType === "sub") &&
    isId(v.purpose) &&
    TOKEN_FIELDS.every((k) => isCount(v[k])) &&
    AMOUNT_FIELDS.every((k) => isAmount(v[k])) &&
    (v.durationMs === null || isCount(v.durationMs)) &&
    (v.ttftMs === null || isCount(v.ttftMs)) &&
    isText(v.stopReason) &&
    (v.errorMessage === null || isText(v.errorMessage))
  );
}

export function isSessionRecord(v: unknown): v is SessionRecord {
  if (!isObject(v)) return false;
  return (
    isId(v.sessionId) &&
    (v.parentSessionId === null || isId(v.parentSessionId)) &&
    isText(v.project) &&
    isText(v.title) &&
    isTimestamp(v.startedAt)
  );
}

export function isBatchEnvelope(v: unknown): v is IngestBatch {
  if (!isObject(v)) return false;
  return (
    isId(v.hostname) &&
    isText(v.ompVersion) &&
    isText(v.extensionVersion) &&
    Array.isArray(v.sessions) &&
    Array.isArray(v.calls) &&
    v.calls.length <= MAX_CALLS_PER_BATCH
  );
}
