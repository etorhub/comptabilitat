/**
 * The subscriptions of a personal espai: the confirmed series filed under
 * Subscripcions, what each one costs in a year and which ones have gone up.
 *
 * The price is that of the last charge. The amount somebody confirmed may be
 * older than the last rise.
 */

import { and, asc, eq, gte, inArray } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  categories,
  recurringOccurrences,
  transactions,
  type Cadence,
} from "../db/schema/index.ts";
import { Decimal, money, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { addDays, daysBetween } from "../lib/time.ts";
import { ON_TIME_MARGIN_DAYS } from "./recurring.ts";
import { listSeries, type SeriesView } from "./recurring-list.ts";

const SUBSCRIPTIONS_SLUG = "oci-i-cultura-subscripcions";

const CHARGES_A_YEAR: Record<Cadence, number> = {
  weekly: 52,
  biweekly: 26,
  monthly: 12,
  bimonthly: 6,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
};

/** A little over a year, so a yearly subscription has two charges to compare. */
const LOOK_BACK_DAYS = 400;
/** One charged in another currency moves by cents every month. */
const MIN_RISE = new Decimal("0.02");

export interface SubscriptionView {
  id: number;
  name: string;
  cadence: Cadence;
  /** Positive, like the rest. */
  price: MoneyString;
  yearlyCost: MoneyString;
  next: string | null;
  /** Days past the day it was expected, once the usual margin is over. */
  daysLate: number;
  /** What it cost before the last rise. Null when it has not gone up. */
  before: MoneyString | null;
}

export interface Subscriptions {
  /** The dearest in a year first. */
  list: SubscriptionView[];
  yearlyCost: MoneyString;
  monthlyCost: MoneyString;
  /** What the rises add in a year. */
  yearlyRise: MoneyString;
  /** Detected and still to be confirmed: they are not in the list. */
  proposals: number;
}

/** The price before the last change, if that change was a rise. `prices` is oldest first. */
export function priceBeforeRise(prices: string[]): MoneyString | null {
  const last = prices.at(-1);
  if (last === undefined) return null;
  const now = money(last).abs();
  const before = prices
    .map((price) => money(price).abs())
    .findLast((price) => price.minus(now).abs().gt(price.times(MIN_RISE)));
  return before !== undefined && before.lt(now) ? toMoneyString(before) : null;
}

async function chargesOf(
  ledgerId: number,
  series: SeriesView[],
  since: string,
): Promise<Map<number, string[]>> {
  const charges = new Map<number, string[]>();
  if (series.length === 0) return charges;
  const rows = await db
    .select({ seriesId: recurringOccurrences.seriesId, amount: transactions.amount })
    .from(recurringOccurrences)
    .innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
    .where(
      and(
        inArray(
          recurringOccurrences.seriesId,
          series.map(({ id }) => id),
        ),
        eq(transactions.ledgerId, ledgerId),
        gte(transactions.bookingDate, since),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));
  for (const { seriesId, amount } of rows) {
    charges.set(seriesId, [...(charges.get(seriesId) ?? []), amount]);
  }
  return charges;
}

const yearly = (price: MoneyString, cadence: Cadence) =>
  money(price).times(CHARGES_A_YEAR[cadence]);

function toSubscription(series: SeriesView, prices: string[], today: string): SubscriptionView {
  const price = toMoneyString(money(prices.at(-1) ?? series.expectedAmount).abs());
  const next = series.nextExpectedDate;
  const late = next === null ? 0 : daysBetween(next, today);
  return {
    id: series.id,
    name: series.label,
    cadence: series.cadence,
    price,
    yearlyCost: toMoneyString(yearly(price, series.cadence)),
    next,
    daysLate: late > ON_TIME_MARGIN_DAYS ? late : 0,
    before: priceBeforeRise(prices),
  };
}

export async function subscriptions(ledgerId: number, today: string): Promise<Subscriptions> {
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.ledgerId, ledgerId), eq(categories.slug, SUBSCRIPTIONS_SLUG)))
    .limit(1);
  const all = (await listSeries(ledgerId, { statuses: ["active", "suggested"] })).filter(
    (series) => series.categoryId === category?.id && money(series.expectedAmount).isNegative(),
  );
  const active = all.filter((series) => series.status === "active");
  const charges = await chargesOf(ledgerId, active, addDays(today, -LOOK_BACK_DAYS));

  const list = active
    .map((series) => toSubscription(series, charges.get(series.id) ?? [], today))
    .toSorted((a, b) => money(b.yearlyCost).comparedTo(money(a.yearlyCost)));

  let cost = ZERO;
  let rise = ZERO;
  for (const { yearlyCost, before, cadence } of list) {
    cost = cost.plus(money(yearlyCost));
    if (before !== null) rise = rise.plus(money(yearlyCost)).minus(yearly(before, cadence));
  }
  return {
    list,
    yearlyCost: toMoneyString(cost),
    monthlyCost: toMoneyString(cost.dividedBy(12)),
    yearlyRise: toMoneyString(rise),
    proposals: all.length - active.length,
  };
}
