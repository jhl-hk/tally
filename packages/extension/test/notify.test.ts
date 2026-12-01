import { describe, expect, test } from "bun:test";
import { decideNotice } from "../src/notify";
import type { SyncResult } from "../src/sync";

const ok = (accepted = 0): SyncResult => ({ accepted, duplicates: 0, rejected: 0, badLines: 0, pendingFiles: 0 });
const offline: SyncResult = { ...ok(), error: "server", status: 403, pendingFiles: 12 };
const rejected: SyncResult = { ...ok(), error: "unauthorized", status: 401 };
const locked: SyncResult = { ...ok(), error: "locked" };

describe("decideNotice", () => {
  test("routine success says nothing", () => {
    expect(decideNotice("ok", ok(3), false)).toEqual({ kind: "ok" });
    expect(decideNotice(null, ok(3), false)).toEqual({ kind: "ok" });
  });

  test("initial history import is announced", () => {
    expect(decideNotice(null, ok(1234), true)).toEqual({
      kind: "ok",
      notice: { message: "tally: uploaded 1,234 calls of history.", type: "info" },
    });
  });

  test("first failure is announced once", () => {
    const first = decideNotice("ok", offline, false);
    expect(first.kind).toBe("offline");
    expect(first.notice?.type).toBe("warning");
    expect(first.notice?.message).toContain("403");
    expect(first.notice?.message).toContain("12 files");
    expect(decideNotice("offline", offline, false)).toEqual({ kind: "offline" });
  });

  test("a different failure is announced", () => {
    expect(decideNotice("offline", rejected, false).notice?.type).toBe("error");
  });

  test("recovery is announced", () => {
    expect(decideNotice("offline", ok(40), false)).toEqual({
      kind: "ok",
      notice: { message: "tally: uploads resumed, 40 new calls.", type: "info" },
    });
  });

  test("missing config is announced once", () => {
    const first = decideNotice(null, "unconfigured", false);
    expect(first.kind).toBe("unconfigured");
    expect(first.notice?.type).toBe("warning");
    expect(decideNotice("unconfigured", "unconfigured", false)).toEqual({ kind: "unconfigured" });
  });

  test("a held lock changes nothing", () => {
    expect(decideNotice("offline", locked, false)).toEqual({ kind: "offline" });
    expect(decideNotice(null, locked, false)).toEqual({ kind: null });
  });

  test("an unexpected error is announced once", () => {
    expect(decideNotice("ok", "crashed", false).notice?.type).toBe("error");
    expect(decideNotice("crashed", "crashed", false)).toEqual({ kind: "crashed" });
  });
});
