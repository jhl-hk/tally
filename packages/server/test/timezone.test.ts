import { describe, expect, test } from "bun:test";
import { addDays, isValidTimeZone, localDate, localMidnightUtc } from "../src/timezone";

describe("timezone", () => {
  test("local midnight in Shanghai", () => {
    expect(new Date(localMidnightUtc("2026-12-01", "Asia/Shanghai")).toISOString()).toBe("2026-11-30T16:00:00.000Z");
  });
  test("local midnight across a DST change", () => {
    expect(new Date(localMidnightUtc("2026-03-08", "America/New_York")).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(new Date(localMidnightUtc("2026-03-09", "America/New_York")).toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });
  test("local date of an instant", () => {
    expect(localDate(Date.parse("2026-11-30T16:30:00Z"), "Asia/Shanghai")).toBe("2026-12-01");
    expect(localDate(Date.parse("2026-11-30T16:30:00Z"), "UTC")).toBe("2026-11-30");
  });
  test("addDays crosses months", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  test("validates zones", () => {
    expect(isValidTimeZone("Asia/Tokyo")).toBe(true);
    expect(isValidTimeZone("Mars/Base")).toBe(false);
  });
});
