/**
 * Money and dates as this runtime's Catalan `Intl` draws them. The strings are
 * pinned so a Bun or ICU upgrade that changes grouping or month names fails
 * here, in one place, instead of across the pages.
 */

import { describe, expect, test } from "bun:test";

import { dayHeader, estimate, money, relative, shortDate } from "../../src/lib/format.ts";

const NBSP = "\u00a0";
const MINUS = "\u2212";

describe("money", () => {
  test("signs, groups, and uses the true minus", () => {
    expect(money(2150)).toBe(`+2.150,00${NBSP}€`);
    expect(money(-13.72)).toBe(`${MINUS}13,72${NBSP}€`);
    expect(money(0)).toBe(`0,00${NBSP}€`);
    expect(money("1234.50")).toBe(`+1.234,50${NBSP}€`);
  });
});

describe("estimate", () => {
  test("rounds to the euro and marks the figure as a forecast", () => {
    expect(estimate(2390)).toBe(`≈ 2.390${NBSP}€`);
    expect(estimate(-12.4)).toBe(`≈ ${MINUS}12${NBSP}€`);
  });
});

describe("shortDate", () => {
  test("drops «de» and does not shift a calendar day on a UTC clock", () => {
    expect(shortDate("2026-12-10")).toBe("10 des.");
    expect(shortDate(new Date("2026-12-10T00:00:00Z"))).toBe("10 des.");
  });
});

describe("dayHeader", () => {
  test("keeps the long weekday form", () => {
    expect(dayHeader("2026-12-10")).toBe("Dijous, 10 de desembre");
  });
});

describe("relative", () => {
  const now = new Date("2026-12-10T12:00:00Z");

  test("says avui, ahir, or a count of days, then a short date", () => {
    expect(relative(new Date("2026-12-10T15:00:00Z"), now)).toBe("avui");
    expect(relative(new Date("2026-12-09T12:00:00Z"), now)).toBe("ahir");
    expect(relative(new Date("2026-12-07T12:00:00Z"), now)).toBe("fa 3 dies");
    expect(relative(new Date("2026-12-02T12:00:00Z"), now)).toBe("2 des.");
  });
});
