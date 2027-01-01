import { describe, expect, test } from "bun:test";

import { predictability, type Expense } from "../../src/services/predictability-rules.ts";

let id = 0;
const expense = (
  day: string,
  amount: string,
  kind: Expense["kind"] = "habitual",
  expected: string | null = null,
): Expense => ({ id: (id += 1), day, amount, kind, expected });

/** 10 € a day, every month, as one purchase. */
const TEN_A_DAY: [string, number][] = [
  ["2026-01", 31],
  ["2026-02", 28],
  ["2026-03", 31],
];
const history = () =>
  TEN_A_DAY.map(([month, days]) => expense(`${month}-10`, `${days * 10}.00`));

/** April 2026, with January as the first whole month. */
const april = (...own: Expense[]) => {
  const result = predictability([...history(), ...own], "2026-01", "2026-05");
  expect(result.months.map(({ month }) => month)).toEqual(["2026-04"]);
  const [score] = result.months;
  if (!score) throw new Error("April is not scored");
  return score;
};

describe("a month, euro by euro", () => {
  test("a bill that comes as expected is foreseen whole", () => {
    expect(april(expense("2026-04-03", "50.00", "bill", "50.00"))).toMatchObject({
      bills: "50.00",
      unforeseen: "0.00",
      index: 100,
      causes: [],
    });
  });

  test("a dearer bill is foreseen up to what was expected", () => {
    const score = april(expense("2026-04-03", "80.00", "bill", "60.00"));
    expect(score).toMatchObject({ bills: "60.00", unforeseen: "20.00", index: 75 });
    expect(score.causes).toMatchObject([{ why: "dearer", extra: "20.00", amount: "80.00" }]);
  });

  test("a cheaper bill does not count for more than it cost", () => {
    expect(april(expense("2026-04-03", "40.00", "bill", "60.00"))).toMatchObject({
      foreseen: "40.00",
      index: 100,
    });
  });

  test("the first charge of a bill, and one of a paused recurrent, were not foreseen", () => {
    const score = april(
      expense("2026-04-03", "50.00", "bill"),
      expense("2026-04-04", "30.00", "paused"),
    );
    expect(score).toMatchObject({ foreseen: "0.00", unforeseen: "80.00", index: 0 });
    expect(score.causes.map(({ why }) => why)).toEqual(["new", "paused"]);
  });

  test("the rest is foreseen up to the daily average of the months before", () => {
    const score = april(expense("2026-04-03", "250.00"), expense("2026-04-09", "150.00"));
    // Thirty days at 10 €.
    expect(score).toMatchObject({ habitual: "300.00", unforeseen: "100.00", index: 75 });
    // The largest purchase alone explains what went over.
    expect(score.causes).toMatchObject([{ why: "purchase", amount: "250.00", extra: null }]);
  });

  test("room left by one part does not cover another", () => {
    const score = april(
      expense("2026-04-03", "20.00", "bill", "100.00"),
      expense("2026-04-09", "360.00"),
    );
    expect(score).toMatchObject({ foreseen: "320.00", unforeseen: "60.00" });
  });

  test("what comes after the month does not change it", () => {
    const before = april(expense("2026-04-09", "360.00"));
    const later = predictability(
      [...history(), expense("2026-04-09", "360.00"), expense("2026-05-09", "9000.00")],
      "2026-01",
      "2026-06",
    );
    expect(later.months[0]?.index).toBe(before.index);
  });

  test("a month with nothing spent has no index, and counts as no surprise", () => {
    expect(april()).toMatchObject({ spent: "0.00", unforeseen: "0.00", index: null });
  });
});

describe("the months together", () => {
  /** Nothing habitual, and one new bill of each amount from April on. */
  const surprises = (amounts: number[], current: string) =>
    predictability(
      amounts.map((amount, index) => {
        const month = String(4 + index);
        const day =
          4 + index > 12
            ? `2027-${String(index - 8).padStart(2, "0")}-05`
            : `2026-${month.padStart(2, "0")}-05`;
        return expense(day, amount.toFixed(2), "bill");
      }),
      "2026-01",
      current,
    );

  test("three whole months before the first one that is scored", () => {
    expect(predictability(history(), "2026-01", "2026-04").months).toEqual([]);
    expect(predictability([], "2026-04", "2026-04").index).toBeNull();
  });

  test("the margin leaves out the two worst of twelve months", () => {
    const result = surprises([10, 20, 30, 40, 50, 60, 70, 80, 90, 100.2, 900, 500], "2027-04");
    expect(result.months).toHaveLength(12);
    expect(result.margin).toEqual({ amount: "101.00", within: 10 });
    expect(result.worst?.month).toBe("2027-02");
  });

  test("with fewer than twelve it leaves out the worst one", () => {
    const result = surprises([10, 20, 30, 40, 50, 900], "2026-10");
    expect(result.margin).toEqual({ amount: "50.00", within: 5 });
  });

  test("five months are too few for a margin", () => {
    expect(surprises([10, 20, 30, 40, 50], "2026-09").margin).toBeNull();
  });

  test("never more than twelve months", () => {
    const long = predictability([expense("2024-02-01", "10.00")], "2024-01", "2026-05");
    expect(long.months.map(({ month }) => month)).toHaveLength(12);
    expect(long.months[0]?.month).toBe("2025-05");
  });

  test("the index of the period weighs each month by what it cost", () => {
    const result = predictability(
      [
        expense("2026-04-05", "100.00", "bill", "100.00"),
        expense("2026-05-05", "300.00", "bill", "0.00"),
      ],
      "2026-01",
      "2026-06",
    );
    expect(result).toMatchObject({ spent: "400.00", foreseen: "100.00", index: 25 });
  });
});
