/**
 * The rules of Estalvi: when a month closes, what a streak survives and what
 * the month is expected to end with.
 */

import { describe, expect, test } from "bun:test";

import {
  closingDay,
  inForce,
  isClosed,
  project,
  standings,
  startingPoints,
  suggestions,
  type UsualSpend,
} from "../../src/services/savings-rules.ts";

const results = (marks: string, first = "2026-01") =>
  [...marks].map((mark, index) => {
    const at = Number(first.slice(0, 4)) * 12 + Number(first.slice(5)) - 1 + index;
    return {
      month: `${String(Math.floor(at / 12))}-${String((at % 12) + 1).padStart(2, "0")}`,
      achieved: mark === "x",
    };
  });
const last = (marks: string, first?: string) =>
  [...standings(results(marks, first)).values()].at(-1);

describe("closing a month", () => {
  test("it closes on the third of the next one", () => {
    expect(closingDay("2026-12")).toBe("2027-01-03");
    expect(isClosed("2026-11", "2026-12-02")).toBe(false);
    expect(isClosed("2026-11", "2026-12-03")).toBe(true);
  });

  test("a goal holds until a later one replaces it", () => {
    const rows = [
      { month: "2026-05", amount: "200" },
      { month: "2026-02", amount: "100" },
    ];
    expect(inForce(rows, "2026-01")).toBeNull();
    expect(inForce(rows, "2026-04")?.amount).toBe("100");
    expect(inForce(rows, "2026-09")?.amount).toBe("200");
  });
});

describe("the streak", () => {
  test("the first miss of the year keeps it and does not add to it", () => {
    expect(last("xxx-")).toMatchObject({ state: "joker", streak: 3, heldBy: "2026-04" });
    expect(last("xxx-xx")).toMatchObject({ state: "achieved", streak: 5, best: 5 });
  });

  test("the second miss of the year breaks it, and the record stays", () => {
    expect(last("xxx-xx-")).toMatchObject({ state: "missed", streak: 0, best: 5 });
    expect(last("xxx-xx-x")).toMatchObject({ streak: 1, best: 5, heldBy: null });
  });

  test("a new year brings a new joker", () => {
    expect(last("x-x-", "2026-11")).toMatchObject({ state: "joker", streak: 2 });
    expect(last("-x-x", "2026-11")).toMatchObject({ state: "achieved", streak: 2 });
  });
});

describe("the projection", () => {
  const month = { saved: "1440.22", goal: "1200.00", upcoming: "0.00", daily: "15.00" };

  test("takes the usual spending off what is saved", () => {
    expect(project({ ...month, daysLeft: 12 })).toEqual({
      expected: "1260.22",
      margin: "240.22",
      perDay: "20.02",
      gap: "60.22",
    });
  });

  test("a bill still to come leaves less margin", () => {
    const { expected, margin } = project({ ...month, upcoming: "-300.00", daysLeft: 12 });
    expect(margin).toBe("-59.78");
    expect(expected).toBe("960.22");
  });

  test("the last day has no margin per day", () => {
    expect(project({ ...month, daysLeft: 0 }).perDay).toBeNull();
  });
});

describe("proposals", () => {
  test("the starting points are round and different", () => {
    expect(startingPoints("1249.00").map((p) => p.amount)).toEqual([
      "1100.00",
      "1250.00",
      "1350.00",
    ]);
    expect(startingPoints("-80.00").map((p) => p.amount)).toEqual(["25.00", "50.00", "100.00"]);
    for (const mean of ["50", "55", "120", "199", "499", "500", "9000"]) {
      const amounts = startingPoints(mean).map((p) => p.amount);
      expect(new Set(amounts).size).toBe(amounts.length);
    }
  });

  test("a challenge is proposed where there is a choice", () => {
    const row = (categoryId: number, usual: string, fixedShare = 0): UsualSpend => ({
      categoryId,
      name: String(categoryId),
      color: "",
      usual,
      fixedShare,
    });
    const usual = [row(1, "54"), row(2, "109"), row(3, "500", 0.9), row(4, "12"), row(5, "80")];
    expect(suggestions(usual, [5]).map((s) => [s.categoryId, s.limit])).toEqual([
      [2, "90.00"],
      [1, "45.00"],
    ]);
  });
});
