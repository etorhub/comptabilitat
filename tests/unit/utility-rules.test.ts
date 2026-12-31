/**
 * The rules of Subministraments: what the next bill should be, when one has
 * gone too far, and why.
 */

import { describe, expect, test } from "bun:test";

import { parseQuantity } from "../../src/routes/utilities/utilities.schema.ts";
import {
  cadence,
  coming,
  doubtful,
  expected,
  expectedOf,
  hasSpiked,
  margin,
  reasons,
  shiftMonths,
  yearBefore,
  yearTotal,
  type Bill,
} from "../../src/services/utility-rules.ts";

const series = (amounts: number[], first: string, every = 1): Bill[] =>
  amounts.map((amount, index) => ({
    id: index + 1,
    day: shiftMonths(first, index * every),
    amount: amount.toFixed(2),
    quantity: null,
    energy: null,
    isOneOff: false,
  }));

// The sample bills of the approved design, charged on the 5th.
const KWH = [
  [312, 298, 262, 214, 176, 168, 204, 221, 187, 172, 193, 238],
  [305, 301, 254, 221, 181, 175, 223, 238, 190, 178, 204, 331],
].flat();
const ELECTRICITY = KWH.map((quantity, index): Bill => {
  const energy = Math.round(quantity * (index < 20 ? 0.142 : 0.158) * 100) / 100;
  const amount = ((energy + 14.1) * 1.0511 + 0.81) * 1.21;
  return {
    id: index + 1,
    day: shiftMonths("2025-01-05", index),
    amount: amount.toFixed(2),
    quantity: String(quantity),
    energy: energy.toFixed(2),
    isOneOff: false,
  };
});
const december = ELECTRICITY.at(-1) as Bill;
const yearAgo = ELECTRICITY[11] as Bill;

describe("the bill of a year before", () => {
  test("the cadence comes from the usual gap", () => {
    expect(cadence(ELECTRICITY)).toBe(1);
    expect(cadence(series([1, 1, 1, 1], "2026-01-31", 2))).toBe(2);
    expect(cadence([])).toBe(1);
  });

  test("a month without that day takes its last one", () => {
    expect(shiftMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(shiftMonths("2028-02-29", -12)).toBe("2027-02-28");
  });

  test("it does not need the same day, and it is not another month's", () => {
    const bills = series([50, 60], "2025-03-28");
    expect(yearBefore(bills, "2026-04-03", 1)?.id).toBe(1);
    expect(yearBefore(bills, "2026-07-01", 1)).toBeNull();
  });
});

describe("the next bill", () => {
  test("is last year's, moved by how the half year went", () => {
    const next = expected(ELECTRICITY, "2027-01-05", 1);
    expect(next).toMatchObject({ amount: "84.07", basis: "adjusted", base: "74.00" });
    expect(next?.trend).toBeCloseTo(0.136, 3);
    expect(margin(ELECTRICITY, 1)).toBeCloseTo(0.08, 2);
  });

  test("the adjustment stops at 30 % either way", () => {
    const doubled = series([...Array(12).fill(50), ...Array(12).fill(100)], "2025-01-05");
    expect(expected(doubled, "2027-01-05", 1)?.amount).toBe("130.00");
    const halved = series([...Array(12).fill(100), ...Array(12).fill(50)], "2025-01-05");
    expect(expected(halved, "2027-01-05", 1)?.amount).toBe("35.00");
  });

  test("with less history it says less", () => {
    const bills = (count: number) => ELECTRICITY.slice(0, count);
    expect(expected(bills(2), "2025-03-05", 1)).toBeNull();
    expect(expected(bills(9), "2025-10-05", 1)?.basis).toBe("average");
    expect(expected(bills(14), "2026-03-05", 1)?.basis).toBe("lastYear");
    expect(expected(bills(18), "2026-07-05", 1)?.basis).toBe("adjusted");
  });

  test("a one-off bill is left out of the calculation", () => {
    const marked = ELECTRICITY.map((bill) =>
      bill === december ? { ...bill, isOneOff: true } : bill,
    );
    expect(Number(expected(marked, "2027-01-05", 1)?.amount)).toBeLessThan(82);
  });

  test("they come at the same pace, and a late one is expected today", () => {
    const days = (today: string) =>
      coming(ELECTRICITY, today, "2027-03-10").map((next) => next.day);
    expect(days("2026-12-10")).toEqual(["2027-01-05", "2027-02-05", "2027-03-05"]);
    expect(days("2027-01-09")[0]).toBe("2027-01-09");
    expect(days("2027-02-20")).toEqual([]);
  });
});

describe("a bill that has shot up", () => {
  const guess = (amount: string) => ({
    amount,
    basis: "average" as const,
    base: amount,
    baseDay: null,
    trend: null,
  });
  const bill = (amount: string): Bill => ({ ...december, amount });

  test("needs both the percentage and the money", () => {
    expect(hasSpiked(december, expectedOf(ELECTRICITY, december, 1), 25)).toBe(true);
    expect(hasSpiked(bill("120.00"), guess("100.00"), 25)).toBe(false);
    expect(hasSpiked(bill("21.00"), guess("15.00"), 25)).toBe(false);
    expect(hasSpiked(december, expectedOf(ELECTRICITY, december, 1), 30)).toBe(false);
  });

  test("one marked as one-off has not", () => {
    const marked = { ...bill("300.00"), isOneOff: true };
    expect(hasSpiked(marked, guess("100.00"), 25)).toBe(false);
  });
});

describe("why it went up", () => {
  test("the three parts add up to the cent", () => {
    expect(reasons(december, yearAgo)).toEqual({
      consumption: "13.21",
      price: "5.29",
      rest: "5.03",
      total: "23.53",
    });
  });

  test("without the energy of both bills there is nothing to split", () => {
    expect(reasons(december, { ...yearAgo, energy: null })).toBeNull();
    expect(reasons(december, { ...yearAgo, quantity: "0" })).toBeNull();
  });

  test("a year is compared bill by bill, or not at all", () => {
    expect(yearTotal(ELECTRICITY, "2026-12-10", 1)).toEqual({
      now: "751.19",
      before: "704.65",
    });
    expect(yearTotal(ELECTRICITY.slice(3), "2026-12-10", 1).before).toBeNull();
  });
});

describe("a consumption with a zero too many", () => {
  const april = ELECTRICITY[15] as Bill;

  test("asks, and proposes it without the zero", () => {
    expect(doubtful(ELECTRICITY, april, "2210", 1)).toMatchObject({ instead: "221" });
    expect(doubtful(ELECTRICITY, april, "2215", 1)?.instead).toBeNull();
    expect(doubtful(ELECTRICITY, april, "400", 1)).toBeNull();
    expect(doubtful(ELECTRICITY, april, "0", 1)).toBeNull();
  });

  test("the first one has nothing to be measured against", () => {
    expect(doubtful(series([50, 50], "2026-01-05"), april, "9999", 1)).toBeNull();
  });
});

describe("what is typed in a box", () => {
  test("a point before three digits separates thousands", () => {
    expect(["331", "12,5", "12.5", "1.204", "1.204,5"].map(parseQuantity)).toEqual([
      "331",
      "12.5",
      "12.5",
      "1204",
      "1204.5",
    ]);
    expect(["", "abc", "-3", "1,2345", "1.2.3"].map(parseQuantity)).toEqual(
      Array(5).fill(null),
    );
  });
});
