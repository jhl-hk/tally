import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import type { AgentType, CallRecord } from "@tally/shared";

export interface SessionHeader {
  sessionId: string;
  cwd: string;
  startedAt: string;
  title: string;
  parentSessionPath: string | null;
  continuationOf: string | null;
}

type Json = Record<string, unknown>;

function asObject(v: unknown): Json | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : null;
}
function text(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}
function label(v: unknown): string {
  return typeof v === "string" && v.length > 0 ? v : "unknown";
}
function amount(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}
function count(v: unknown): number {
  return Math.round(amount(v));
}
function millis(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

/** Parses the first two lines of a file: optional title record, then the session header. */
export function parseHead(head: string): SessionHeader | "not-session" | "incomplete" {
  const complete = head.split("\n").slice(0, -1);
  let title = "";
  for (let i = 0; i < Math.min(complete.length, 2); i++) {
    let obj: Json | null;
    try {
      obj = asObject(JSON.parse(complete[i] as string));
    } catch {
      return "not-session";
    }
    if (obj?.type === "title" && i === 0) {
      title = text(obj.title);
      continue;
    }
    if (obj?.type === "session" && typeof obj.id === "string" && obj.id.length > 0) {
      return {
        sessionId: obj.id,
        cwd: text(obj.cwd),
        startedAt: text(obj.timestamp, new Date(0).toISOString()),
        title: title || text(obj.title),
        parentSessionPath: typeof obj.parentSession === "string" ? obj.parentSession : null,
        continuationOf: typeof obj.continuationOf === "string" ? obj.continuationOf : null,
      };
    }
    return "not-session";
  }
  return complete.length >= 2 ? "not-session" : "incomplete";
}

export function readHead(path: string, maxBytes = 64 * 1024): string {
  const fd = openSync(path, "r");
  try {
    const size = Math.min(fstatSync(fd).size, maxBytes);
    const buf = Buffer.allocUnsafe(size);
    readSync(fd, buf, 0, size, 0);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** Reads complete lines from `offset`. A partial trailing line is left for the next read. */
export function readCompleteLines(path: string, offset: number): { lines: string[]; nextOffset: number } {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    if (size <= offset) return { lines: [], nextOffset: offset };
    const buf = Buffer.allocUnsafe(size - offset);
    readSync(fd, buf, 0, buf.length, offset);
    const end = buf.lastIndexOf(0x0a);
    if (end < 0) return { lines: [], nextOffset: offset };
    return { lines: buf.subarray(0, end).toString("utf8").split("\n"), nextOffset: offset + end + 1 };
  } finally {
    closeSync(fd);
  }
}

/** Maps an assistant message or a model_usage entry to a call. Everything else returns null. */
export function entryToCall(entry: unknown, sessionId: string, agentType: AgentType): CallRecord | null {
  const e = asObject(entry);
  if (!e || typeof e.id !== "string" || typeof e.timestamp !== "string") return null;
  if (Number.isNaN(Date.parse(e.timestamp))) return null;

  let src: Json;
  let purpose: string;
  const message = asObject(e.message);
  if (e.type === "message" && message?.role === "assistant" && asObject(message.usage)) {
    src = message;
    purpose = "chat";
  } else if (e.type === "model_usage" && asObject(e.usage)) {
    src = e;
    purpose = label(e.purpose);
  } else {
    return null;
  }

  const usage = asObject(src.usage) as Json;
  const cost = asObject(usage.cost) ?? {};
  return {
    sessionId,
    entryId: e.id,
    ts: new Date(e.timestamp).toISOString(),
    provider: label(src.provider),
    model: label(src.model),
    api: label(src.api),
    agentType,
    purpose,
    input: count(usage.input),
    output: count(usage.output),
    cacheRead: count(usage.cacheRead),
    cacheWrite: count(usage.cacheWrite),
    reasoning: count(usage.reasoningTokens),
    totalTokens: count(usage.totalTokens),
    premiumRequests: amount(usage.premiumRequests),
    costInput: amount(cost.input),
    costOutput: amount(cost.output),
    costCacheRead: amount(cost.cacheRead),
    costCacheWrite: amount(cost.cacheWrite),
    costTotal: amount(cost.total),
    durationMs: millis(src.duration),
    ttftMs: millis(src.ttft),
    stopReason: text(src.stopReason),
    errorMessage: typeof src.errorMessage === "string" ? src.errorMessage : null,
  };
}
