/**
 * The rules of Estalvi, without the database.
 *
 * Months are `YYYY-MM`. A month closes on the third of the next one, so that
 * its last movements have had time to arrive from the bank.
 */

import { Decimal, money, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { addMonths } from "../lib/time.ts";

const CLOSING_DAY = "03";
export const MAX_CHALLENGES = 3;

/** The day a month closes. */
export function closingDay(month: string): string {
  return `${addMonths(month, 1)}-${CLOSING_DAY}`;
}

export function isClosed(month: string, today: string): boolean {
  return today >= closingDay(month);
}

/** The latest row that had started by that month. */
export function inForce<T extends { month: string }>(rows: T[], month: string): T | null {
  return rows
    .filter((row) => row.month <= month)
    .reduce<T | null>((last, row) => (last && last.month > row.month ? last : row), null);
}

export interface MonthResult {
  month: string;
  achieved: boolean;
}

export interface MonthStanding {
  /** `joker`: missed, but it was the first of its year and the streak holds. */
  state: "achieved" | "joker" | "missed";
  /** Months reached in a row, up to and including this one. */
  streak: number;
  best: number;
  /** The month whose joker is holding this streak together, if there is one. */
  heldBy: string | null;
}

/**
 * How each closed month leaves the streak. `results` go in order and leave no
 * month out. A joker keeps the streak where it was; it does not add to it.
 */
export function standings(results: MonthResult[]): Map<string, MonthStanding> {
  const byMonth = new Map<string, MonthStanding>();
  const jokerSpent = new Set<string>();
  let streak = 0;
  let best = 0;
  let heldBy: string | null = null;

  for (const { month, achieved } of results) {
    const year = month.slice(0, 4);
    let state: MonthStanding["state"] = "achieved";
    if (achieved) {
      streak += 1;
      best = Math.max(best, streak);
    } else if (!jokerSpent.has(year)) {
      state = "joker";
      jokerSpent.add(year);
      heldBy = streak > 0 ? month : null;
    } else {
      state = "missed";
      streak = 0;
      heldBy = null;
    }
    byMonth.set(month, { state, streak, best, heldBy });
  }
  return byMonth;
}

export interface Projection {
  /** What the month will end with, at the usual rate. */
  expected: MoneyString;
  /** What can still be spent before the goal is out of reach. May be negative. */
  margin: MoneyString;
  /** The margin over the days that are left. Null on the last day. */
  perDay: MoneyString | null;
  /** `expected` minus the goal. */
  gap: MoneyString;
}

export function project(input: {
  saved: MoneyString;
  goal: MoneyString;
  /** Confirmed bills and income still to come this month, signed. */
  upcoming: MoneyString;
  /** Usual daily spending. Positive. */
  daily: MoneyString;
  daysLeft: number;
}): Projection {
  const withBills = money(input.saved).plus(money(input.upcoming));
  const expected = withBills.minus(money(input.daily).times(input.daysLeft));
  const margin = withBills.minus(money(input.goal));
  return {
    expected: toMoneyString(expected),
    margin: toMoneyString(margin),
    perDay: input.daysLeft > 0 ? toMoneyString(margin.dividedBy(input.daysLeft)) : null,
    gap: toMoneyString(expected.minus(money(input.goal))),
  };
}

const roundTo = (value: Decimal, step: number) =>
  value.dividedBy(step).toDecimalPlaces(0).times(step);

export function average(values: MoneyString[]): MoneyString {
  if (values.length === 0) return "0.00";
  const total = values.reduce((acc, value) => acc.plus(money(value)), ZERO);
  return toMoneyString(total.dividedBy(values.length));
}

export interface StartingPoint {
  name: string;
  amount: MoneyString;
}

/** Three goals to start from, around what is already left at the end of a month. */
export function startingPoints(mean: MoneyString): StartingPoint[] {
  const base = money(mean);
  // Below this the three would round to the same figure, or to nothing.
  const amounts = base.lt(50)
    ? [25, 50, 100].map((value) => new Decimal(value))
    : [0.88, 1, 1.08].map((factor) =>
        roundTo(base.times(factor), base.gte(500) ? 50 : base.gte(200) ? 10 : 5),
      );
  const names = ["Còmode", base.lt(50) ? "Un pas més" : "Com fins ara", "Exigent"];
  return amounts.flatMap((amount, index) =>
    amounts.findIndex((other) => other.eq(amount)) === index
      ? [{ name: names[index] ?? "", amount: toMoneyString(amount) }]
      : [],
  );
}

export interface UsualSpend {
  categoryId: number;
  name: string;
  color: string;
  /** Mean of a complete month. */
  usual: MoneyString;
  /** The part of it that is a recurring bill, from 0 to 1. */
  fixedShare: number;
}

export interface Suggestion extends UsualSpend {
  limit: MoneyString;
}

/**
 * Challenges worth proposing: where the money goes by choice, asking for
 * around 15 % less. A category made of bills cannot be spent less on.
 */
export function suggestions(usual: UsualSpend[], taken: number[]): Suggestion[] {
  return usual
    .filter(
      (row) =>
        !taken.includes(row.categoryId) && row.fixedShare < 0.5 && money(row.usual).gte(20),
    )
    .toSorted((a, b) => money(b.usual).comparedTo(money(a.usual)))
    .map((row) => {
      const target = money(row.usual).times(0.85);
      const step = target.gte(50) ? 10 : 5;
      return {
        ...row,
        limit: toMoneyString(target.dividedBy(step).floor().times(step)),
      };
    });
}
