import { describe, expect, test } from "bun:test";

import { chargeLateness, usualDayOf } from "../../src/services/recurring-list.ts";

describe("chargeLateness", () => {
  test("a monthly bill is late against its usual day of the month", () => {
    const days = ["2026-09-12", "2026-10-15", "2026-11-12", "2026-12-12"];
    expect(chargeLateness(days, "monthly", 30)).toEqual([0, 3, 0, 0]);
    expect(usualDayOf(days, "monthly")).toBe(12);
  });

  test("a charge a few days early is not late", () => {
    expect(chargeLateness(["2026-09-12", "2026-10-09", "2026-11-12"], "monthly", 30)).toEqual([
      0, 0, 0,
    ]);
  });

  test("a charge at the end of the previous month counts against the next due date", () => {
    const days = ["2026-08-01", "2026-09-01", "2026-09-30", "2026-11-01"];
    expect(chargeLateness(days, "monthly", 30)[2]).toBe(0);
  });

  test("a weekly bill is measured against the previous charge", () => {
    expect(chargeLateness(["2026-12-01", "2026-12-08", "2026-12-18"], "weekly", 7)).toEqual([
      0, 0, 3,
    ]);
    expect(usualDayOf(["2026-12-01"], "weekly")).toBeNull();
  });
});
