/** The month helpers: no database. */

import { describe, expect, test } from "bun:test";

import { addMonths, formatMonth } from "../../src/lib/time.ts";

describe("month helpers", () => {
  test("addMonths crosses years both ways", () => {
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-09", -12)).toBe("2025-09");
  });

  test("formatMonth is Catalan", () => {
    expect(formatMonth("2026-08")).toContain("agost");
    expect(formatMonth("2026-08")).toContain("2026");
  });
});
