import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../src/config";
import { acquireLock, loadState, saveState } from "../src/state";
import { tempDir, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

describe("state", () => {
  test("missing file loads empty state", () => {
    expect(loadState(join(tempDir(), "state.json"))).toEqual({ version: 1, files: {} });
  });
  test("corrupt file loads empty state", () => {
    const path = join(tempDir(), "state.json");
    writeFileSync(path, "{oops");
    expect(loadState(path)).toEqual({ version: 1, files: {} });
  });
  test("round-trips", () => {
    const path = join(tempDir(), "nested/state.json");
    const state = { version: 1 as const, files: { "/a.jsonl": { offset: 42, sessionId: "s", title: "t" } } };
    saveState(path, state);
    expect(loadState(path)).toEqual(state);
  });
});

describe("acquireLock", () => {
  test("second acquire fails until release", () => {
    const path = join(tempDir(), "sync.lock");
    const lock = acquireLock(path, 60_000);
    expect(lock).not.toBeNull();
    expect(acquireLock(path, 60_000)).toBeNull();
    lock?.release();
    expect(existsSync(path)).toBe(false);
    expect(acquireLock(path, 60_000)).not.toBeNull();
  });
  test("takes over a stale lock", () => {
    const path = join(tempDir(), "sync.lock");
    acquireLock(path, 60_000);
    const old = (Date.now() - 120_000) / 1000;
    utimesSync(path, old, old);
    expect(acquireLock(path, 60_000)).not.toBeNull();
  });
  test("takes over a fresh lock whose process is gone", () => {
    const path = join(tempDir(), "sync.lock");
    const dead = Bun.spawnSync(["true"]).pid;
    writeFileSync(path, String(dead));
    expect(acquireLock(path, 60_000)).not.toBeNull();
  });
});

describe("loadConfig", () => {
  test("resolves a relative tokenFile against the config folder", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "token"), "tly_rel");
    const path = join(dir, "config.json");
    writeFileSync(path, JSON.stringify({ url: "https://t.example.com", tokenFile: "token" }));
    expect(loadConfig(path)?.token).toBe("tly_rel");
  });
  test("missing file returns null", () => {
    expect(loadConfig(join(tempDir(), "config.json"))).toBeNull();
  });
  test("requires url and token", () => {
    const path = join(tempDir(), "config.json");
    writeFileSync(path, JSON.stringify({ url: "https://t.example.com" }));
    expect(loadConfig(path)).toBeNull();
  });
  test("defaults hashProject to false", () => {
    const path = join(tempDir(), "config.json");
    writeFileSync(path, JSON.stringify({ url: "https://t.example.com", token: "tly_x" }));
    expect(loadConfig(path)).toEqual({ url: "https://t.example.com", token: "tly_x", hashProject: false });
  });
  test("reads the token from tokenFile and trims it", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "token"), "tly_fromfile\n");
    const path = join(dir, "config.json");
    writeFileSync(path, JSON.stringify({ url: "https://t.example.com", tokenFile: join(dir, "token") }));
    expect(loadConfig(path)).toEqual({ url: "https://t.example.com", token: "tly_fromfile", hashProject: false });
  });
  test("token wins over tokenFile", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "token"), "tly_fromfile");
    const path = join(dir, "config.json");
    writeFileSync(path, JSON.stringify({ url: "https://t.example.com", token: "tly_inline", tokenFile: join(dir, "token") }));
    expect(loadConfig(path)?.token).toBe("tly_inline");
  });
  test("missing or empty tokenFile returns null", () => {
    const dir = tempDir();
    const path = join(dir, "config.json");
    writeFileSync(path, JSON.stringify({ url: "https://t.example.com", tokenFile: join(dir, "absent") }));
    expect(loadConfig(path)).toBeNull();
    writeFileSync(join(dir, "empty"), "\n");
    writeFileSync(path, JSON.stringify({ url: "https://t.example.com", tokenFile: join(dir, "empty") }));
    expect(loadConfig(path)).toBeNull();
  });
});
