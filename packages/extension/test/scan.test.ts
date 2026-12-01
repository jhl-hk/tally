import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listSessionFiles, scanFile } from "../src/scan";
import { assistantLine, modelUsageLine, sessionLine, titleLine, toolResultLine, userLine, writeLines } from "./fixtures";
import { tempDir, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

const opts = { hashProject: false, resolveSessionId: () => "parent-id" };

describe("listSessionFiles", () => {
  test("finds nested jsonl files", () => {
    const root = tempDir();
    writeLines(join(root, "-a/one.jsonl"), [titleLine()]);
    writeLines(join(root, "-a/one/Child.jsonl"), [titleLine()]);
    writeFileSync(join(root, "-a/notes.txt"), "x");
    expect(listSessionFiles(root).map((p) => p.slice(root.length))).toEqual(["/-a/one.jsonl", "/-a/one/Child.jsonl"]);
  });
  test("returns empty for a missing root", () => {
    expect(listSessionFiles(join(tempDir(), "missing"))).toEqual([]);
  });
});

describe("scanFile", () => {
  test("collects assistant and model_usage calls only", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [
      titleLine("t"),
      sessionLine({ id: "s1", cwd: "/work/p" }),
      userLine("u1"),
      assistantLine("a1"),
      toolResultLine("r1"),
      modelUsageLine("m1", "title"),
    ]);
    const scan = scanFile(path, undefined, opts);
    expect(scan?.calls.map((c) => [c.entryId, c.purpose, c.agentType])).toEqual([
      ["a1", "chat", "main"],
      ["m1", "title", "main"],
    ]);
    expect(scan?.session).toEqual({
      sessionId: "s1",
      parentSessionId: null,
      project: "/work/p",
      title: "t",
      startedAt: "2026-12-01T04:44:01.552Z",
    });
  });

  test("tags subagent files and resolves the parent id", () => {
    const path = join(tempDir(), "p/Child.jsonl");
    writeLines(path, [titleLine(), sessionLine({ id: "c1", parentSession: "/x/p.jsonl" }), assistantLine("a1")]);
    const scan = scanFile(path, undefined, opts);
    expect(scan?.calls[0]?.agentType).toBe("sub");
    expect(scan?.session?.parentSessionId).toBe("parent-id");
  });

  test("skips copied entries older than the session header", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [
      titleLine(),
      sessionLine({ id: "s1", timestamp: "2026-12-01T04:44:20.000Z" }),
      modelUsageLine("m1"),
      assistantLine("a1"),
    ]);
    expect(scanFile(path, undefined, opts)?.calls.map((c) => c.entryId)).toEqual(["a1"]);
  });

  test("tags continuation sessions as main without a parent", () => {
    const path = join(tempDir(), "c.jsonl");
    writeLines(path, [titleLine(), sessionLine({ id: "c1", parentSession: "p0", continuationOf: "p0" }), assistantLine("a1")]);
    const scan = scanFile(path, undefined, opts);
    expect(scan?.calls[0]?.agentType).toBe("main");
    expect(scan?.session?.parentSessionId).toBeNull();
  });

  test("marks non-session files as skipped", () => {
    const path = join(tempDir(), "changes.jsonl");
    writeLines(path, ['{"type":"change","at":1}', '{"type":"change","at":2}']);
    expect(scanFile(path, undefined, opts)).toMatchObject({ calls: [], session: null, state: { skip: true } });
    expect(scanFile(path, { offset: 0, skip: true }, opts)).toBeNull();
  });

  test("returns null while the header is unwritten", () => {
    const path = join(tempDir(), "s.jsonl");
    writeFileSync(path, `${titleLine()}\n`);
    expect(scanFile(path, undefined, opts)).toBeNull();
  });

  test("resumes from the saved offset without a session record", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine("t"), sessionLine({ id: "s1" }), assistantLine("a1")]);
    const first = scanFile(path, undefined, opts);
    appendFileSync(path, `${assistantLine("a2")}\n`);
    const third = scanFile(path, first?.state, opts);
    expect(third?.calls.map((c) => c.entryId)).toEqual(["a2"]);
    expect(third?.session?.sessionId).toBe("s1");
  });

  test("skips an unchanged file without reading it", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine("t"), sessionLine({ id: "s1" }), assistantLine("a1")]);
    const first = scanFile(path, undefined, opts);
    expect(first?.state.size).toBe(statSync(path).size);
    expect(first?.state.mtimeMs).toBe(statSync(path).mtimeMs);
    expect(scanFile(path, first?.state, opts)).toBeNull();
  });

  test("rereads a same-size title rewrite with a new mtime", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine("old"), sessionLine({ id: "s1" })]);
    utimesSync(path, 1_000, 1_000);
    const first = scanFile(path, undefined, opts);
    writeLines(path, [titleLine("new"), sessionLine({ id: "s1" })]);
    utimesSync(path, 2_000, 2_000);
    expect(first?.state.size).toBe(statSync(path).size);
    expect(scanFile(path, first?.state, opts)?.session?.title).toBe("new");
  });

  test("rereads the head with 64 KB when the header line exceeds 4 KB", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine("x".repeat(6000)), sessionLine({ id: "s1" }), assistantLine("a1")]);
    expect(scanFile(path, undefined, opts)?.session?.sessionId).toBe("s1");
  });

  test("sends the session again when the title changes", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine("old"), sessionLine({ id: "s1" })]);
    const first = scanFile(path, undefined, opts);
    writeLines(path, [titleLine("new"), sessionLine({ id: "s1" })]);
    expect(scanFile(path, first?.state, opts)?.session?.title).toBe("new");
  });

  test("rereads from the start when the file shrank", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine(), sessionLine({ id: "s1" }), assistantLine("a1"), assistantLine("a2")]);
    const first = scanFile(path, undefined, opts);
    writeLines(path, [titleLine(), sessionLine({ id: "s1" }), assistantLine("a1")]);
    expect(scanFile(path, first?.state, opts)?.calls.map((c) => c.entryId)).toEqual(["a1"]);
  });

  test("hashes the project when configured", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine(), sessionLine({ id: "s1", cwd: "/secret/path" })]);
    const scan = scanFile(path, undefined, { ...opts, hashProject: true });
    expect(scan?.session?.project).toBe(createHash("sha256").update("/secret/path").digest("hex"));
  });

  test("counts unparseable lines", () => {
    const path = join(tempDir(), "s.jsonl");
    writeLines(path, [titleLine(), sessionLine({ id: "s1" }), "{not json", assistantLine("a1")]);
    const scan = scanFile(path, undefined, opts);
    expect(scan?.badLines).toBe(1);
    expect(scan?.calls).toHaveLength(1);
  });
});
