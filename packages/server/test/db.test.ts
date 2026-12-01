import { afterAll, describe, expect, test } from "bun:test";
import { getSessionSecret, openDb } from "../src/db";
import { listDevices, mergeDevice, renameDevice, upsertDevice } from "../src/devices";
import { createIngestToken, listIngestTokens, revokeIngestToken, verifyIngestToken } from "../src/tokens";
import { tempDbPath, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

const versions = { ompVersion: "19.1.0", extensionVersion: "27.0.0" };

describe("db", () => {
  test("session secret is generated once and persists", () => {
    const path = tempDbPath();
    const a = getSessionSecret(openDb(path));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(getSessionSecret(openDb(path))).toBe(a);
  });
});

describe("tokens", () => {
  test("created token verifies; stored only as hash", () => {
    const db = openDb(tempDbPath());
    const token = createIngestToken(db, "laptop");
    expect(token).toStartWith("tly_");
    expect(verifyIngestToken(db, token)).toBe(true);
    expect(verifyIngestToken(db, `${token}x`)).toBe(false);
    const raw = db.query("SELECT token_hash FROM ingest_tokens").get() as { token_hash: string };
    expect(raw.token_hash).not.toContain(token);
    expect(listIngestTokens(db)[0]?.lastUsedAt).not.toBeNull();
  });
  test("revoked token fails", () => {
    const db = openDb(tempDbPath());
    const token = createIngestToken(db, "laptop");
    revokeIngestToken(db, listIngestTokens(db)[0]?.id as number);
    expect(verifyIngestToken(db, token)).toBe(false);
  });
});

describe("devices", () => {
  test("upsert returns a stable id per hostname", () => {
    const db = openDb(tempDbPath());
    const a = upsertDevice(db, { hostname: "mac", ...versions }, "2026-12-01T00:00:00.000Z");
    const b = upsertDevice(db, { hostname: "mac", ...versions }, "2026-12-01T01:00:00.000Z");
    expect(b).toBe(a);
    expect(listDevices(db)[0]).toMatchObject({ hostname: "mac", lastSyncAt: "2026-12-01T01:00:00.000Z" });
  });
  test("merge redirects future uploads and lists the alias", () => {
    const db = openDb(tempDbPath());
    const now = "2026-12-01T00:00:00.000Z";
    const oldId = upsertDevice(db, { hostname: "old-name", ...versions }, now);
    const newId = upsertDevice(db, { hostname: "new-name", ...versions }, now);
    mergeDevice(db, oldId, newId);
    expect(upsertDevice(db, { hostname: "old-name", ...versions }, now)).toBe(newId);
    expect(listDevices(db)).toHaveLength(1);
    expect(listDevices(db)[0]?.aliases).toEqual(["old-name"]);
  });
  test("merge into itself throws", () => {
    const db = openDb(tempDbPath());
    const id = upsertDevice(db, { hostname: "mac", ...versions }, "2026-12-01T00:00:00.000Z");
    expect(() => mergeDevice(db, id, id)).toThrow();
  });
  test("rename sets the label", () => {
    const db = openDb(tempDbPath());
    const id = upsertDevice(db, { hostname: "mac", ...versions }, "2026-12-01T00:00:00.000Z");
    renameDevice(db, id, "Work laptop");
    expect(listDevices(db)[0]?.label).toBe("Work laptop");
  });
});
