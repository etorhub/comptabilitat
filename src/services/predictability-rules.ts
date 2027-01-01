/**
 * How much of what an espai spends was foreseen, without the database.
 *
 * Every euro of a closed month goes to one place: a bill, up to what it was
 * expected to be; the habitual spending, up to the average of the months
 * before; or nobody foresaw it. Nothing here knows what came after the month.
 */

import { addMonths, daysBetween } from "../lib/time.ts";
import { Decimal, money, sum, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";

export const INDEX_MONTHS = 12;
/** Whole months of history before one can be scored. */
export const MONTHS_BEFORE = 3;
/** Scored months before there is a margin to speak of. */
export const ENOUGH_MONTHS = 6;
const SHOWN_CAUSES = 3;

export interface Expense {
  id: number;
  /** The day it counts on in Informes. */
  day: string;
  /** Positive. */
  amount: MoneyString;
  /**
   * `bill`: of a confirmed recurrent or a utility. `paused`: of one somebody
   * took out of the forecast. `habitual`: everything else.
   */
  kind: "bill" | "paused" | "habitual";
  /** What was expected of a bill. Null when it was the first one. */
  expected: MoneyString | null;
}

export interface Cause {
  id: number;
  amount: MoneyString;
  /** How much of it nobody foresaw. Null for a purchase: only their total is known. */
  extra: MoneyString | null;
  why: "new" | "dearer" | "paused" | "purchase";
}

export interface MonthScore {
  month: string;
  spent: MoneyString;
  /** Bills, up to what each one was expected to be. */
  bills: MoneyString;
  /** Habitual spending, up to the average of the months before. */
  habitual: MoneyString;
  foreseen: MoneyString;
  unforeseen: MoneyString;
  /** Whole percent. Null when nothing was spent. */
  index: number | null;
  /** What weighs the most in `unforeseen`, largest first. */
  causes: Cause[];
}

export interface Margin {
  /** In whole euros, rounded up, so that the months it covers are really covered. */
  amount: MoneyString;
  /** How many of the scored months did not go over it. */
  within: number;
}

export interface Predictability {
  /** Oldest first. */
  months: MonthScore[];
  spent: MoneyString;
  foreseen: MoneyString;
  index: number | null;
  margin: Margin | null;
  worst: MonthScore | null;
}

const daysIn = (month: string) => daysBetween(`${month}-01`, `${addMonths(month, 1)}-01`);

const total = (expenses: Expense[]) => sum(expenses.map(({ amount }) => amount));

const percent = (part: Decimal, whole: Decimal) =>
  whole.isZero() ? null : part.dividedBy(whole).times(100).round().toNumber();

/** What a month of habitual spending was expected to cost, from the ones before. */
function habitualAllowance(
  byMonth: Map<string, Expense[]>,
  month: string,
  firstWhole: string,
): Decimal {
  const yearBefore = addMonths(month, -INDEX_MONTHS);
  let spent = ZERO;
  let days = 0;
  for (
    let before = firstWhole > yearBefore ? firstWhole : yearBefore;
    before < month;
    before = addMonths(before, 1)
  ) {
    const own = (byMonth.get(before) ?? []).filter(({ kind }) => kind === "habitual");
    spent = spent.plus(total(own));
    days += daysIn(before);
  }
  return days === 0 ? ZERO : spent.dividedBy(days).times(daysIn(month)).toDecimalPlaces(2);
}

/** The largest purchases, until they add up to what went over the average. */
function purchases(habitual: Expense[], over: Decimal): Cause[] {
  const causes: Cause[] = [];
  let explained = ZERO;
  for (const { id, amount } of habitual.toSorted((a, b) =>
    money(b.amount).comparedTo(money(a.amount)),
  )) {
    if (explained.gte(over) || causes.length === SHOWN_CAUSES) break;
    causes.push({ id, amount, extra: null, why: "purchase" });
    explained = explained.plus(amount);
  }
  return causes;
}

const weight = (cause: Cause) => money(cause.extra ?? cause.amount);

function scoreMonth(month: string, expenses: Expense[], allowance: Decimal): MonthScore {
  const habitual = expenses.filter(({ kind }) => kind === "habitual");
  let bills = ZERO;
  const causes: Cause[] = [];
  for (const { id, kind, amount, expected } of expenses) {
    if (kind === "habitual") continue;
    const known = kind === "paused" ? ZERO : Decimal.min(money(amount), money(expected ?? "0"));
    const extra = money(amount).minus(known);
    bills = bills.plus(known);
    if (extra.lt(1)) continue;
    causes.push({
      id,
      amount,
      extra: toMoneyString(extra),
      why: kind === "paused" ? "paused" : expected === null ? "new" : "dearer",
    });
  }

  const spent = total(expenses);
  const usual = Decimal.min(total(habitual), allowance);
  const over = total(habitual).minus(usual);
  const foreseen = bills.plus(usual);

  return {
    month,
    spent: toMoneyString(spent),
    bills: toMoneyString(bills),
    habitual: toMoneyString(usual),
    foreseen: toMoneyString(foreseen),
    unforeseen: toMoneyString(spent.minus(foreseen)),
    index: percent(foreseen, spent),
    causes: [...causes, ...(over.lt(1) ? [] : purchases(habitual, over))]
      .toSorted((a, b) => weight(b).comparedTo(weight(a)))
      .slice(0, SHOWN_CAUSES),
  };
}

/**
 * What nobody foresaw in a month, leaving out the two worst of twelve, or the
 * worst one when there are fewer. Anyone can check it by counting months.
 */
function marginOf(months: MonthScore[]): Margin | null {
  if (months.length < ENOUGH_MONTHS) return null;
  const sorted = months
    .map(({ unforeseen }) => money(unforeseen))
    .toSorted((a, b) => a.comparedTo(b));
  const leftOut = months.length === INDEX_MONTHS ? 2 : 1;
  const amount = (sorted[sorted.length - 1 - leftOut] ?? ZERO).ceil();
  return {
    amount: toMoneyString(amount),
    within: sorted.filter((value) => value.lte(amount)).length,
  };
}

/** The last twelve closed months, or the ones that have enough before them. */
export function predictability(
  expenses: Expense[],
  /** `YYYY-MM`: the first month that is all there. */
  firstWhole: string,
  /** `YYYY-MM`: the open month, which is not scored. */
  current: string,
): Predictability {
  const byMonth = Map.groupBy(expenses, ({ day }) => day.slice(0, 7));
  const yearAgo = addMonths(current, -INDEX_MONTHS);
  const firstScored = addMonths(firstWhole, MONTHS_BEFORE);
  const months: MonthScore[] = [];
  for (
    let month = firstScored > yearAgo ? firstScored : yearAgo;
    month < current;
    month = addMonths(month, 1)
  ) {
    months.push(
      scoreMonth(
        month,
        byMonth.get(month) ?? [],
        habitualAllowance(byMonth, month, firstWhole),
      ),
    );
  }

  const spent = sum(months.map((month) => month.spent));
  const foreseen = sum(months.map((month) => month.foreseen));
  return {
    months,
    spent: toMoneyString(spent),
    foreseen: toMoneyString(foreseen),
    index: percent(foreseen, spent),
    margin: marginOf(months),
    worst: months.reduce<MonthScore | null>(
      (worst, month) =>
        worst === null || money(month.unforeseen).gt(money(worst.unforeseen)) ? month : worst,
      null,
    ),
  };
}
