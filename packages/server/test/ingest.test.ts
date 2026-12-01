import { afterAll, describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { openDb } from "../src/db";
import { ingestBatch } from "../src/ingest";
import { createIngestToken } from "../src/tokens";
import { makeBatch, makeCall, makeSession } from "./helpers";
import { tempDbPath, removeTempDirs } from "./tmp";

afterAll(removeTempDirs);

function app() {
  const db = openDb(tempDbPath());
  const token = createIngestToken(db, "test");
  const a = createApp({
    db,
    secret: "s".repeat(64),
    baseUrl: "http://localhost:3000",
    allowedAid: "aid-1",
    oidc: async () => {
      throw new Error("not used");
    },
  });
  const post = (body: unknown, auth = `Bearer ${token}`) =>
    a.request("/api/ingest", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body: JSON.stringify(body),
    });
  return { db, post };
}

describe("ingestBatch", () => {
  test("resubmitting adds no rows", () => {
    const db = openDb(tempDbPath());
    const batch = makeBatch([makeCall({ entryId: "a" }), makeCall({ entryId: "b" })]);
    expect(ingestBatch(db, batch)).toEqual({ accepted: 2, duplicates: 0, rejected: 0 });
    expect(ingestBatch(db, batch)).toEqual({ accepted: 0, duplicates: 2, rejected: 0 });
    expect((db.query("SELECT COUNT(*) AS n FROM calls").get() as { n: number }).n).toBe(2);
  });
  test("the same session from another host counts once under the first host", () => {
    const db = openDb(tempDbPath());
    ingestBatch(db, makeBatch([makeCall()], "mac"));
    expect(ingestBatch(db, makeBatch([makeCall()], "linux")).duplicates).toBe(1);
    const row = db.query("SELECT d.hostname FROM calls c JOIN devices d ON d.id = c.device_id").get() as { hostname: string };
    expect(row.hostname).toBe("mac");
  });
  test("an invalid record is rejected alone", () => {
    const db = openDb(tempDbPath());
    const bad = { ...makeCall({ entryId: "bad" }), input: -5 };
    expect(ingestBatch(db, makeBatch([makeCall({ entryId: "ok" }), bad]))).toEqual({ accepted: 1, duplicates: 0, rejected: 1 });
  });
  test("a later session record updates the title", () => {
    const db = openDb(tempDbPath());
    ingestBatch(db, makeBatch([makeCall()]));
    ingestBatch(db, makeBatch([], "mac", [makeSession({ title: "Renamed" })]));
    expect((db.query("SELECT title FROM sessions").get() as { title: string }).title).toBe("Renamed");
  });
});

describe("POST /api/ingest", () => {
  test("accepts a valid batch", async () => {
    const { post } = app();
    const res = await post(makeBatch([makeCall()]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, duplicates: 0, rejected: 0 });
  });
  test("rejects a bad token", async () => {
    const { post } = app();
    expect((await post(makeBatch([makeCall()]), "Bearer nope")).status).toBe(401);
    expect((await post(makeBatch([makeCall()]), "")).status).toBe(401);
  });
  test("rejects a malformed envelope", async () => {
    const { post } = app();
    expect((await post({ hostname: "mac" })).status).toBe(400);
  });
});
