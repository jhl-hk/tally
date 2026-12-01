import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { entryToCall, parseHead, readCompleteLines, readHead } from "../src/parse";
import { assistantLine, modelUsageLine, sessionLine, titleLine, toolResultLine, userLine, writeLines } from "./fixtures";
import { tempDir, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

describe("parseHead", () => {
  test("reads title and session header", () => {
    const head = parseHead(`${titleLine("chiyoda-3d")}\n${sessionLine({ id: "s1", cwd: "/a" })}\n`);
    expect(head).toEqual({
      sessionId: "s1",
      cwd: "/a",
      startedAt: "2026-12-01T04:44:01.552Z",
      title: "chiyoda-3d",
      parentSessionPath: null,
      continuationOf: null,
    });
  });
  test("reads continuationOf", () => {
    const head = parseHead(`${titleLine()}\n${sessionLine({ id: "c", parentSession: "p", continuationOf: "p" })}\n`);
    expect(head).toMatchObject({ continuationOf: "p" });
  });
  test("reads parentSession path", () => {
    const head = parseHead(`${titleLine()}\n${sessionLine({ id: "c", parentSession: "/s/p.jsonl" })}\n`);
    expect(head).toMatchObject({ sessionId: "c", parentSessionPath: "/s/p.jsonl" });
  });
  test("truncates title and cwd to 4096 characters", () => {
    const head = parseHead(`${titleLine("t".repeat(5000))}\n${sessionLine({ id: "s1", cwd: "c".repeat(5000) })}\n`);
    expect(head).toMatchObject({ title: "t".repeat(4096), cwd: "c".repeat(4096) });
  });
  test("rejects non-session files", () => {
    expect(parseHead(`{"type":"change","at":1}\n{"type":"change","at":2}\n`)).toBe("not-session");
  });
  test("waits for an unfinished header", () => {
    expect(parseHead(`${titleLine()}\n{"type":"sess`)).toBe("incomplete");
  });
});

describe("entryToCall", () => {
  test("maps an assistant message", () => {
    const call = entryToCall(JSON.parse(assistantLine("85cc8607")), "s1", "main");
    expect(call).toEqual({
      sessionId: "s1",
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
    });
  });
  test("truncates errorMessage and stopReason to 4096 characters", () => {
    const line = JSON.parse(assistantLine("a1"));
    line.message.errorMessage = "e".repeat(5000);
    line.message.stopReason = "s".repeat(5000);
    const call = entryToCall(line, "s1", "main");
    expect(call?.errorMessage).toHaveLength(4096);
    expect(call?.stopReason).toHaveLength(4096);
  });
  test("maps reasoning tokens", () => {
    const call = entryToCall(JSON.parse(assistantLine("a", { reasoningTokens: 120 })), "s1", "main");
    expect(call?.reasoning).toBe(120);
  });
  test("maps a model_usage entry with its purpose", () => {
    const call = entryToCall(JSON.parse(modelUsageLine("f72c34ab", "compaction:summary")), "s1", "sub");
    expect(call).toMatchObject({ entryId: "f72c34ab", purpose: "compaction:summary", agentType: "sub", ttftMs: null });
  });
  test("ignores tool results with usage", () => {
    expect(entryToCall(JSON.parse(toolResultLine("t1")), "s1", "main")).toBeNull();
  });
  test("ignores user messages", () => {
    expect(entryToCall(JSON.parse(userLine("u1")), "s1", "main")).toBeNull();
  });
});

describe("readCompleteLines", () => {
  test("stops before a partial trailing line and resumes", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine(), sessionLine({ id: "s1" })]);
    appendFileSync(path, assistantLine("a1").slice(0, 30));
    const first = readCompleteLines(path, 0);
    expect(first.lines).toHaveLength(2);
    appendFileSync(path, `${assistantLine("a1").slice(30)}\n`);
    const second = readCompleteLines(path, first.nextOffset);
    expect(second.lines).toEqual([assistantLine("a1")]);
  });
  test("returns nothing when no new bytes", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine()]);
    const { nextOffset } = readCompleteLines(path, 0);
    expect(readCompleteLines(path, nextOffset)).toEqual({ lines: [], nextOffset });
  });
  test("counts multi-byte characters by bytes", () => {
    const path = join(tempDir(), "s.jsonl");
    writeFileSync(path, `${titleLine("标题")}\n`);
    const { nextOffset } = readCompleteLines(path, 0);
    expect(nextOffset).toBe(Buffer.byteLength(`${titleLine("标题")}\n`));
  });
});

describe("readHead", () => {
  test("reads the start of a file", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine(), sessionLine({ id: "s1" })]);
    expect(readHead(path)).toStartWith('{"type":"title"');
  });
});
