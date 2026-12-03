import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { IngestBatch } from "@tally/shared";
import { loadState } from "../src/state";
import { runSync, type SyncDeps } from "../src/sync";
import { assistantLine, modelUsageLine, sessionLine, titleLine, writeLines } from "./fixtures";
import { tempDir, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

function setup(status = 200) {
  const root = tempDir();
  const sessionsDir = join(root, "sessions");
  const parent = join(sessionsDir, "-w/2026_p.jsonl");
  writeLines(parent, [titleLine("main"), sessionLine({ id: "p1" }), assistantLine("a1"), modelUsageLine("m1")]);
  writeLines(join(sessionsDir, "-w/2026_p/Child.jsonl"), [
    titleLine(),
    sessionLine({ id: "c1", parentSession: parent }),
    assistantLine("a1"),
  ]);
  writeLines(join(sessionsDir, "-w/2026_p/changes.jsonl"), ['{"type":"change"}', '{"type":"change"}']);
  const sent: IngestBatch[] = [];
  const deps: SyncDeps = {
    sessionsDir,
    statePath: join(root, "tally/state.json"),
    lockPath: join(root, "tally/sync.lock"),
    url: "https://tally.example.com",
    token: "tok",
    hashProject: false,
    hostname: "mac",
    ompVersion: "19.1.0",
    extensionVersion: "27.0.0",
    fetch: (async (_u: URL, init: RequestInit) => {
      const batch = JSON.parse(init.body as string) as IngestBatch;
      sent.push(batch);
      return new Response(JSON.stringify({ accepted: batch.calls.length, duplicates: 0, rejected: 0 }), { status });
    }) as unknown as typeof fetch,
  };
  return { deps, sent, parent };
}

describe("runSync", () => {
  test("uploads all calls and resolves the subagent parent", async () => {
    const { deps, sent } = setup();
    const result = await runSync(deps);
    expect(result).toMatchObject({ accepted: 3, pendingFiles: 0 });
    expect(result.error).toBeUndefined();
    const calls = sent.flatMap((b) => b.calls);
    expect(calls.map((c) => `${c.sessionId}/${c.entryId}/${c.agentType}`).sort()).toEqual([
      "c1/a1/sub",
      "p1/a1/main",
      "p1/m1/main",
    ]);
    const child = sent.flatMap((b) => b.sessions).find((s) => s.sessionId === "c1");
    expect(child?.parentSessionId).toBe("p1");
    expect(sent[0]?.hostname).toBe("mac");
  });

  test("resolves a bare-id parentSession to that id", async () => {
    const { deps, sent } = setup();
    writeLines(join(deps.sessionsDir, "-w/2026_q/Bare.jsonl"), [
      titleLine(),
      sessionLine({ id: "c2", parentSession: "q-parent-id" }),
      assistantLine("b1"),
    ]);
    await runSync(deps);
    const child = sent.flatMap((b) => b.sessions).find((s) => s.sessionId === "c2");
    expect(child?.parentSessionId).toBe("q-parent-id");
  });

  test("drops the parent link when the parent file is missing", async () => {
    const { deps, sent } = setup();
    writeLines(join(deps.sessionsDir, "-w/2026_r/Gone.jsonl"), [
      titleLine(),
      sessionLine({ id: "c3", parentSession: "/missing/2026_r.jsonl" }),
      assistantLine("g1"),
    ]);
    await runSync(deps);
    const child = sent.flatMap((b) => b.sessions).find((s) => s.sessionId === "c3");
    expect(child?.parentSessionId).toBeNull();
  });

  test("second run sends only new lines", async () => {
    const { deps, sent, parent } = setup();
    await runSync(deps);
    sent.length = 0;
    expect((await runSync(deps)).accepted).toBe(0);
    sent.length = 0;
    appendFileSync(parent, `${assistantLine("a2")}\n`);
    await runSync(deps);
    expect(sent.flatMap((b) => b.calls).map((c) => c.entryId)).toEqual(["a2"]);
  });

  test("forgets state for deleted session files", async () => {
    const { deps } = setup();
    await runSync(deps);
    const child = join(deps.sessionsDir, "-w/2026_p/Child.jsonl");
    expect(loadState(deps.statePath).files[child]).toBeDefined();
    rmSync(child);
    await runSync(deps);
    expect(loadState(deps.statePath).files[child]).toBeUndefined();
  });

  test("sends one empty heartbeat batch when nothing is pending", async () => {
    const { deps, sent } = setup();
    await runSync(deps);
    sent.length = 0;
    const result = await runSync(deps);
    expect(result.error).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ hostname: "mac", sessions: [], calls: [] });
  });

  test("a rejected heartbeat reports unauthorized", async () => {
    const { deps } = setup(401);
    const empty = join(deps.sessionsDir, "..", "empty");
    expect((await runSync({ ...deps, sessionsDir: empty })).error).toBe("unauthorized");
  });

  test("reports the omp version from the newest runtime.version entry", async () => {
    const { deps, sent } = setup();
    await runSync({ ...deps, ompVersion: "env-version" });
    expect(sent.every((b) => b.ompVersion === "19.1.0")).toBe(true);
    sent.length = 0;
    await runSync({ ...deps, ompVersion: "env-version" });
    expect(sent.map((b) => b.ompVersion)).toEqual(["19.1.0"]);
  });

  test("falls back to the given omp version without runtime entries", async () => {
    const { deps, sent } = setup();
    const sessionsDir = join(deps.sessionsDir, "..", "plain");
    writeLines(join(sessionsDir, "-w/x.jsonl"), [titleLine(), sessionLine({ id: "x1" }), assistantLine("x1")]);
    await runSync({ ...deps, sessionsDir, ompVersion: "env-version" });
    expect(sent[0]?.ompVersion).toBe("env-version");
  });

  test("failed upload keeps offsets", async () => {
    const { deps } = setup(503);
    const result = await runSync(deps);
    expect(result).toMatchObject({ error: "server", status: 503, pendingFiles: 2 });
    const state = loadState(deps.statePath);
    for (const [path, file] of Object.entries(state.files)) {
      if (!file.skip) expect({ path, offset: file.offset }).toEqual({ path, offset: 0 });
    }
  });

  test("reports a held lock", async () => {
    const { deps } = setup();
    const { acquireLock } = await import("../src/state");
    const lock = acquireLock(deps.lockPath, 60_000);
    expect((await runSync(deps)).error).toBe("locked");
    lock?.release();
  });
});
