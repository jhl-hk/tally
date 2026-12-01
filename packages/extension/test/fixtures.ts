import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const titleLine = (title = ""): string =>
  JSON.stringify({ type: "title", v: 1, title, updatedAt: "2026-12-01T04:44:23.181Z", pad: " ".repeat(40) });

export const sessionLine = (o: {
  id: string;
  cwd?: string;
  parentSession?: string;
  continuationOf?: string;
  timestamp?: string;
}): string =>
  JSON.stringify({
    type: "session",
    version: 3,
    id: o.id,
    timestamp: o.timestamp ?? "2026-12-01T04:44:01.552Z",
    cwd: o.cwd ?? "/work/proj",
    ...(o.parentSession ? { parentSession: o.parentSession } : {}),
    ...(o.continuationOf ? { continuationOf: o.continuationOf } : {}),
  });

export const assistantLine = (id: string, usage: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: "message",
    id,
    parentId: "00000000",
    timestamp: "2026-12-01T04:44:23.159Z",
    message: {
      role: "assistant",
      api: "anthropic-messages",
      provider: "anthropic",
      model: "claude-opus-5-5",
      usage: {
        input: 4,
        output: 553,
        cacheRead: 25868,
        cacheWrite: 19937,
        totalTokens: 46362,
        cost: { input: 0.000016, output: 0.01106, cacheRead: 0.0051736, cacheWrite: 0.159496, total: 0.1757456 },
        ...usage,
      },
      stopReason: "toolUse",
      duration: 6754.032,
      ttft: 2036.489,
      errorMessage: null,
    },
  });

export const modelUsageLine = (id: string, purpose = "auto-thinking"): string =>
  JSON.stringify({
    type: "model_usage",
    id,
    parentId: "00000000",
    timestamp: "2026-12-01T04:44:16.354Z",
    runtime: { version: "19.1.0" },
    purpose,
    role: "judge",
    api: "anthropic-messages",
    provider: "anthropic",
    model: "claude-opus-5-5",
    usage: {
      input: 453,
      output: 3,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 456,
      cost: { input: 0.001812, output: 0.00006, cacheRead: 0, cacheWrite: 0, total: 0.001872 },
    },
    stopReason: "stop",
    duration: 1495.005,
  });

export const toolResultLine = (id: string): string =>
  JSON.stringify({
    type: "message",
    id,
    parentId: "00000000",
    timestamp: "2026-12-01T04:44:30.000Z",
    message: { role: "toolResult", toolName: "web_search", details: { usage: { input: 10, output: 10 } } },
  });

export const userLine = (id: string): string =>
  JSON.stringify({
    type: "message",
    id,
    parentId: "00000000",
    timestamp: "2026-12-01T04:44:10.000Z",
    message: { role: "user", content: "secret prompt text" },
  });

export function writeLines(path: string, lines: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map((l) => `${l}\n`).join(""));
}
