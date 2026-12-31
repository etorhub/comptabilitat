/**
 * The rules of Subministraments, without the database.
 *
 * Bills go in order, oldest first, with their amount in positive. The bill of
 * a year before is the nearest one to that day, because a company never
 * charges on exactly the same date.
 */

import { Decimal, money, sum, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { daysBetween } from "../lib/time.ts";

export interface Bill {
  /** The movement that paid it. */
  id: number;
  day: string;
  amount: MoneyString;
  quantity: string | null;
  energy: MoneyString | null;
  isOneOff: boolean;
}

const DAYS_PER_MONTH = 30.44;
/** How far from the same day a year before a bill can be, per month it covers. */
const SLACK_DAYS = 20;
const MAX_TREND = 0.3;
const MIN_MARGIN = 0.05;
/** Bills needed before there is anything to say about the next one. */
export const ENOUGH_BILLS = 3;
/** However big the percentage, less than this is not worth an interruption. */
export const MIN_SPIKE = 15;

/** The same day some months later, or the last one of a shorter month. */
export function shiftMonths(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last)))
    .toISOString()
    .slice(0, 10);
}

/** Every how many months a bill comes, by the usual gap between them. */
export function cadence(bills: Pick<Bill, "day">[]): number {
  const gaps = bills
    .slice(-12)
    .flatMap((bill, index, all) => {
      const before = all[index - 1];
      return before ? [daysBetween(before.day, bill.day)] : [];
    })
    .toSorted((a, b) => a - b);
  const middle = gaps[Math.floor(gaps.length / 2)] ?? DAYS_PER_MONTH;
  return Math.min(12, Math.max(1, Math.round(middle / DAYS_PER_MONTH)));
}

export function yearBefore<T extends Pick<Bill, "day">>(
  bills: T[],
  day: string,
  every: number,
): T | null {
  const target = shiftMonths(day, -12);
  const away = (bill: T) => Math.abs(daysBetween(target, bill.day));
  const nearest = bills.reduce<T | null>(
    (best, bill) => (best && away(best) <= away(bill) ? best : bill),
    null,
  );
  // With yearly bills the slack would reach the bill itself.
  return nearest && away(nearest) <= Math.min(SLACK_DAYS * every, 150) ? nearest : null;
}

export interface Expectation {
  amount: MoneyString;
  /**
   * `adjusted`: the same time last year, moved by how the last half year went.
   * `lastYear`: the same, without enough history to adjust it.
   * `average`: the last half year, when there is no year before.
   */
  basis: "adjusted" | "lastYear" | "average";
  /** What it starts from. */
  base: MoneyString;
  /** The bill it starts from, when it is one. */
  baseDay: string | null;
  /** 0.136 is 13.6 % more. Only when `adjusted`. */
  trend: number | null;
}

/** Half a year of bills, or three when they come too far apart. */
const halfYear = (every: number) => Math.max(ENOUGH_BILLS, Math.round(6 / every));

/** What a bill on `day` should be, knowing only the ones in `known`. */
export function expected(known: Bill[], day: string, every: number): Expectation | null {
  const usual = known.filter((bill) => !bill.isOneOff);
  const recent = usual.slice(-halfYear(every));
  if (recent.length < ENOUGH_BILLS) return null;

  const base = yearBefore(usual, day, every);
  if (base === null) {
    const mean = toMoneyString(sum(recent.map((bill) => bill.amount)).dividedBy(recent.length));
    return { amount: mean, basis: "average", base: mean, baseDay: null, trend: null };
  }

  const before = recent.map((bill) => yearBefore(usual, bill.day, every));
  const old = sum(before.map((bill) => bill?.amount ?? "0"));
  const from = { base: base.amount, baseDay: base.day };
  if (recent.length < halfYear(every) || before.includes(null) || old.isZero()) {
    return { ...from, amount: base.amount, basis: "lastYear", trend: null };
  }
  const ratio = sum(recent.map((bill) => bill.amount)).dividedBy(old);
  const held = Decimal.min(1 + MAX_TREND, Decimal.max(1 - MAX_TREND, ratio));
  return {
    ...from,
    amount: toMoneyString(money(base.amount).times(held)),
    basis: "adjusted",
    trend: held.minus(1).toNumber(),
  };
}

/** What each bill should have been, judged with the ones before it. */
export function expectedOf(bills: Bill[], bill: Bill, every: number): Expectation | null {
  return expected(bills.slice(0, bills.indexOf(bill)), bill.day, every);
}

/** How wrong the forecast has been lately: 0.08 is 8 % on average. */
export function margin(bills: Bill[], every: number): number {
  const misses = bills
    .filter((bill) => !bill.isOneOff)
    .slice(-halfYear(every))
    .flatMap((bill) => {
      const guess = expectedOf(bills, bill, every);
      return guess === null || money(bill.amount).isZero()
        ? []
        : [money(guess.amount).minus(bill.amount).abs().dividedBy(bill.amount).toNumber()];
    });
  if (misses.length === 0) return MIN_MARGIN;
  return Math.max(MIN_MARGIN, misses.reduce((total, miss) => total + miss, 0) / misses.length);
}

export interface Coming extends Expectation {
  day: string;
  low: MoneyString;
  high: MoneyString;
}

/** Two bills without one: whatever it was, it is over. */
export function hasStopped(bills: Pick<Bill, "day">[], today: string, every: number): boolean {
  const last = bills.at(-1);
  return !last || shiftMonths(last.day, every * 2) < today;
}

/**
 * The bills still to come up to a day. One that is late is expected today, and
 * a utility that has gone two bills without one has stopped.
 */
export function coming(bills: Bill[], today: string, until: string): Coming[] {
  const last = bills.at(-1);
  const every = cadence(bills);
  if (!last || hasStopped(bills, today, every)) return [];

  const miss = margin(bills, every);
  const next: Coming[] = [];
  for (let step = 1; ; step += 1) {
    const due = shiftMonths(last.day, every * step);
    const day = due < today ? today : due;
    if (day > until) return next;
    const guess = expected(bills, due, every);
    if (guess === null) return [];
    const amount = money(guess.amount);
    next.push({
      ...guess,
      day,
      low: toMoneyString(amount.times(Math.max(0, 1 - miss))),
      high: toMoneyString(amount.times(1 + miss)),
    });
  }
}

/** Over what was expected by enough of a percentage, and by enough money. */
export function hasSpiked(bill: Bill, guess: Expectation | null, pct: number): boolean {
  if (guess === null || bill.isOneOff) return false;
  const over = money(bill.amount).minus(guess.amount);
  return over.gt(MIN_SPIKE) && over.gt(money(guess.amount).times(pct).dividedBy(100));
}

/** Euros per unit, with the decimals a bill gives. */
export function unitPrice(bill: Pick<Bill, "quantity" | "energy">): Decimal | null {
  if (bill.quantity === null || bill.energy === null) return null;
  const quantity = money(bill.quantity);
  return quantity.isZero() ? null : money(bill.energy).dividedBy(quantity);
}

export interface Reasons {
  /** At last year's price, what the change in consumption costs. */
  consumption: MoneyString;
  price: MoneyString;
  /** Standing charges and taxes: what the energy does not explain. */
  rest: MoneyString;
  total: MoneyString;
}

/** Why a bill differs from the one a year before. The three always add up. */
export function reasons(now: Bill, before: Bill): Reasons | null {
  const oldPrice = unitPrice(before);
  if (oldPrice === null || unitPrice(now) === null) return null;
  const total = money(now.amount).minus(before.amount);
  const energy = money(now.energy).minus(money(before.energy));
  const consumption = money(now.quantity)
    .minus(money(before.quantity))
    .times(oldPrice)
    .toDecimalPlaces(2);
  return {
    consumption: toMoneyString(consumption),
    price: toMoneyString(energy.minus(consumption)),
    rest: toMoneyString(total.minus(energy)),
    total: toMoneyString(total),
  };
}

export interface YearTotal {
  now: MoneyString;
  /** The same bills a year before. Null when one of them is missing. */
  before: MoneyString | null;
}

/** The last twelve months, each bill against its own a year before. */
export function yearTotal(bills: Bill[], today: string, every: number): YearTotal {
  const start = shiftMonths(today, -12);
  const recent = bills.filter((bill) => bill.day > start);
  const before = recent.map((bill) => yearBefore(bills, bill.day, every));
  return {
    now: toMoneyString(sum(recent.map((bill) => bill.amount))),
    before:
      recent.length === 0 || before.includes(null)
        ? null
        : toMoneyString(sum(before.map((bill) => bill?.amount ?? ZERO))),
  };
}

export interface Doubt {
  /** How many times the usual one it is. */
  times: number;
  /** What it would be without the extra zero, when there is one. */
  instead: string | null;
}

const TOO_MUCH = 6;

/**
 * Whether a consumption looks mistyped. It is measured against the same bill a
 * year before or, without it, against what the others consume per euro.
 */
export function doubtful(
  bills: Bill[],
  bill: Bill,
  quantity: string,
  every: number,
): Doubt | null {
  const typed = money(quantity);
  if (typed.isZero()) return null;
  const others = bills.filter(
    (other) => other.id !== bill.id && money(other.quantity).gt(0) && money(other.amount).gt(0),
  );
  const before = yearBefore(others, bill.day, every);
  const perEuro = others
    .map((other) => money(other.quantity).dividedBy(other.amount))
    .toSorted((a, b) => a.comparedTo(b))[Math.floor(others.length / 2)];
  const usual = before ? money(before.quantity) : perEuro?.times(bill.amount);
  if (usual === undefined || usual.isZero()) return null;

  const times = typed.dividedBy(usual).toNumber();
  if (times < TOO_MUCH) return null;
  const tenth = typed.dividedBy(10);
  return { times, instead: tenth.isInteger() ? tenth.toFixed(0) : null };
}
