/**
 * The bills of an espai: which ones have come this month, which ones have not,
 * and what the next twelve months look like.
 *
 * What is expected comes from the confirmed series and from Subministraments,
 * like the forecast, and a utility takes the place of the series of its
 * category. Money sent to another espai is not a bill.
 */

import { and, asc, eq, gte, inArray, isNotNull, lte, min, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  categories,
  merchants,
  recurringOccurrences,
  transactions,
  type Cadence,
} from "../db/schema/index.ts";
import { ConflictError, NotFoundError } from "../lib/http.ts";
import { Decimal, money, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { addDays, addMonths, daysBetween } from "../lib/time.ts";
import { seriesOfClosedAccounts } from "./connections.ts";
import { countableTransactions } from "./filters.ts";
import { expectedFlow } from "./forecast.ts";
import { detectOperationType, parseDescription } from "./concept.ts";
import { merchantLabel } from "./merchant-label.ts";
import {
  amountToleranceFor,
  createSeriesManual,
  ON_TIME_MARGIN_DAYS,
  recordArrival,
} from "./recurring.ts";
import { listSeries, seriesInWorkspace, type SeriesView } from "./recurring-list.ts";
import { followedUtilities, type UtilityView } from "./utilities.ts";
import { average } from "./savings-rules.ts";
import { expectedOf, hasSpiked, hasStopped, MIN_SPIKE, shiftMonths } from "./utility-rules.ts";

export type BillState = "missing" | "changed" | "new" | "arrived" | "pending";

export interface BillView {
  name: string;
  categoryName: string | null;
  /** When it was charged, or when it is expected. */
  day: string;
  /** Positive. Null when nobody expected it. */
  expected: MoneyString | null;
  /** The expected amount is a guess and not a fixed price. */
  isEstimate: boolean;
  /** Positive. Null while it has not come. */
  amount: MoneyString | null;
  state: BillState;
  daysLate: number;
  /** Subministraments explains it. */
  utilityId: number | null;
  transactionId: number | null;
  /** It has a category, so it can become a recurrent. */
  canBeFixed: boolean;
}

export interface MonthBills {
  month: string;
  previous: string | null;
  next: string | null;
  bills: BillView[];
  arrived: number;
  /** What the ones that came add up to. */
  charged: MoneyString;
  /** Recurrents nobody has confirmed, which are not in the list. */
  proposals: number;
}

const ORDER: BillState[] = ["missing", "changed", "new", "arrived", "pending"];
/** Before this much history every company looks new. */
const KNOWN_MONTHS = 2;
const CHANGE_PCT = 25;
const PREVIOUS_CHARGES = 6;

const positive = (amount: MoneyString) => toMoneyString(money(amount).abs());

const lastDay = (month: string) => addDays(`${addMonths(month, 1)}-01`, -1);

/** A bill that has not come: late, still to come, or not of this month. */
function awaited(due: string, month: string, today: string): "missing" | "pending" | null {
  if (month !== today.slice(0, 7) || due > lastDay(month)) return null;
  return daysBetween(due, today) >= ON_TIME_MARGIN_DAYS ? "missing" : "pending";
}

function utilityBills(utility: UtilityView, month: string, today: string): BillView[] {
  const { bills, every, alertPct, categoryId, name } = utility;
  const base = {
    name: utility.company || name,
    categoryName: name,
    isEstimate: true,
    utilityId: categoryId,
    canBeFixed: false,
  };
  const came = bills
    .filter((bill) => bill.day.startsWith(month))
    .map((bill): BillView => {
      const guess = expectedOf(bills, bill, every);
      return {
        ...base,
        day: bill.day,
        expected: guess?.amount ?? null,
        amount: bill.amount,
        state: hasSpiked(bill, guess, alertPct) ? "changed" : "arrived",
        daysLate: 0,
        transactionId: bill.id,
      };
    });
  const last = bills.at(-1);
  const next = utility.coming[0];
  if (!last || !next || hasStopped(bills, today, every)) return came;
  const day = shiftMonths(last.day, every);
  const state = awaited(day, month, today);
  if (state === null) return came;
  return [
    ...came,
    {
      ...base,
      day,
      expected: next.amount,
      amount: null,
      state,
      daysLate: Math.max(0, daysBetween(day, today)),
      transactionId: null,
    },
  ];
}

interface Charge {
  seriesId: number;
  id: number;
  day: string;
  amount: MoneyString;
}

/**
 * What a charge of a series should have been, from the ones before it. The
 * stored amount is today's: with it, a price somebody accepted would make the
 * older months look wrong.
 */
function usualOf(series: SeriesView, before: Charge[]): MoneyString {
  const known = before.slice(series.amountMode === "exact" ? -1 : -PREVIOUS_CHARGES);
  return known.length === 0
    ? positive(series.expectedAmount)
    : average(known.map((charge) => charge.amount));
}

function hasChanged(series: SeriesView, amount: MoneyString, usual: MoneyString): boolean {
  const away = money(amount).minus(money(usual)).abs();
  return series.amountMode === "exact"
    ? away.gt(amountToleranceFor(money(usual)))
    : away.gt(MIN_SPIKE) && away.gt(money(usual).times(CHANGE_PCT).dividedBy(100));
}

function seriesBills(
  series: SeriesView,
  charges: Charge[],
  month: string,
  today: string,
): BillView[] {
  const base = {
    name: series.label,
    categoryName: series.categoryName,
    isEstimate: series.amountMode !== "exact",
    utilityId: null,
    canBeFixed: false,
  };
  const rows = charges.flatMap((charge, index): BillView[] => {
    if (!charge.day.startsWith(month)) return [];
    const usual = usualOf(series, charges.slice(0, index));
    return [
      {
        ...base,
        day: charge.day,
        expected: usual,
        amount: charge.amount,
        state: hasChanged(series, charge.amount, usual) ? "changed" : "arrived",
        daysLate: 0,
        transactionId: charge.id,
      },
    ];
  });

  // Thirty days after the 1st is the 31st: a monthly bill comes once a month.
  const isOften = series.intervalDays < 28;
  let due = series.nextExpectedDate;
  while (due !== null) {
    const state = awaited(due, month, today);
    const own = due.slice(0, 7);
    if (state === null || (!isOften && rows.some(({ day }) => day.startsWith(own)))) break;
    rows.push({
      ...base,
      day: due,
      expected: positive(series.expectedAmount),
      amount: null,
      state,
      daysLate: Math.max(0, daysBetween(due, today)),
      transactionId: null,
    });
    due = addDays(due, Math.max(1, series.intervalDays));
  }
  return rows;
}

/** Direct debits of a company that had never charged anything in this espai. */
async function newBills(ledgerId: number, month: string, first: string): Promise<BillView[]> {
  if (first > shiftMonths(`${month}-01`, -KNOWN_MONTHS)) return [];
  const rows = await db
    .select({
      id: transactions.id,
      day: transactions.bookingDate,
      amount: transactions.amount,
      description: transactions.description,
      merchant: merchantLabel,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
    })
    .from(transactions)
    .innerJoin(merchants, eq(merchants.id, transactions.merchantId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        countableTransactions({ workspaces: ledgerId, onlyExpenses: true }),
        gte(transactions.bookingDate, `${month}-01`),
        lte(transactions.bookingDate, lastDay(month)),
        sql`not exists (
          select 1 from transactions as abans
          where abans.ledger_id = ${transactions.ledgerId}
            and abans.merchant_id = ${transactions.merchantId}
            and (abans.booking_date, abans.id) < (${transactions.bookingDate}, ${transactions.id})
        )`,
        sql`not exists (
          select 1 from recurring_occurrences as aparicio
          join recurring_series as serie on serie.id = aparicio.series_id
          where aparicio.transaction_id = ${transactions.id} and serie.status = 'active'
        )`,
      ),
    );
  return rows
    .filter((row) => detectOperationType(row.description) === "rebut")
    .map((row) => ({
      name: row.merchant || parseDescription(row.description).title,
      categoryName: row.categoryName,
      day: row.day,
      expected: null,
      isEstimate: false,
      amount: positive(row.amount),
      state: "new",
      daysLate: 0,
      utilityId: null,
      transactionId: row.id,
      canBeFixed: row.categoryId !== null,
    }));
}

async function chargesOf(ledgerId: number, seriesIds: number[]): Promise<Charge[]> {
  if (seriesIds.length === 0) return [];
  const rows = await db
    .select({
      seriesId: recurringOccurrences.seriesId,
      id: transactions.id,
      day: transactions.bookingDate,
      amount: transactions.amount,
    })
    .from(recurringOccurrences)
    .innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
    .where(
      and(
        countableTransactions({ workspaces: ledgerId, onlyExpenses: true }),
        inArray(recurringOccurrences.seriesId, seriesIds),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));
  return rows.map((row) => ({ ...row, amount: positive(row.amount) }));
}

/** The bills of a month. One outside the history shows the current one. */
export async function monthBills(
  ledgerId: number,
  today: string,
  asked?: string,
): Promise<MonthBills> {
  const current = today.slice(0, 7);
  const [all, closed, utilities, [oldest]] = await Promise.all([
    listSeries(ledgerId, { statuses: ["active", "suggested"] }),
    seriesOfClosedAccounts(ledgerId),
    followedUtilities(ledgerId, today),
    db
      .select({ day: min(transactions.bookingDate) })
      .from(transactions)
      .where(eq(transactions.ledgerId, ledgerId)),
  ]);
  const first = oldest?.day ?? today;
  const month =
    asked !== undefined && asked >= first.slice(0, 7) && asked <= current ? asked : current;

  const bills = all.filter(
    (series) => money(series.expectedAmount).isNegative() && !series.isContribution,
  );
  const active = bills.filter(
    (series) =>
      series.status === "active" && series.includeInForecast && !closed.has(series.id),
  );
  // Somebody paused its series, or its account is closed: nothing is expected.
  const paused = (utility: UtilityView) => {
    const own = bills.filter(
      (series) => series.categoryId === utility.categoryId && series.status === "active",
    );
    return own.length > 0 && !own.some((series) => active.includes(series));
  };
  const followed = utilities.filter((utility) => !paused(utility));
  const byUtility = new Set(
    followed.filter(({ bills: own }) => own.length > 0).map(({ categoryId }) => categoryId),
  );
  const series = active.filter(({ categoryId }) => !byUtility.has(categoryId));

  const [charges, unknown] = await Promise.all([
    chargesOf(
      ledgerId,
      series.map(({ id }) => id),
    ),
    newBills(ledgerId, month, first),
  ]);
  const known = [
    ...followed.flatMap((utility) => utilityBills(utility, month, today)),
    ...series.flatMap((item) =>
      seriesBills(
        item,
        charges.filter((charge) => charge.seriesId === item.id),
        month,
        today,
      ),
    ),
  ];
  // The first bill of a utility is both: the new one says more.
  const fresh = new Set(unknown.map(({ transactionId }) => transactionId));
  const rows = [
    ...known.filter((row) => row.transactionId === null || !fresh.has(row.transactionId)),
    ...unknown,
  ].toSorted(
    (a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.day.localeCompare(b.day),
  );
  const came = rows.filter((row) => row.amount !== null);

  return {
    month,
    previous: month > first.slice(0, 7) ? addMonths(month, -1) : null,
    next: month < current ? addMonths(month, 1) : null,
    bills: rows,
    arrived: came.length,
    charged: toMoneyString(
      came.reduce((total, row) => total.plus(money(row.amount ?? "0")), ZERO),
    ),
    proposals: bills.filter(({ status }) => status === "suggested").length,
  };
}

export interface CalendarMonth {
  month: string;
  /** What comes several times a year, and what comes once or twice. */
  frequent: MoneyString;
  yearly: MoneyString;
}

export interface BillsCalendar {
  months: CalendarMonth[];
  yearly: { name: string; day: string; amount: MoneyString }[];
}

/** The twelve months after this one. */
export async function billsCalendar(ledgerId: number, today: string): Promise<BillsCalendar> {
  const first = addMonths(today.slice(0, 7), 1);
  const { events } = await expectedFlow(ledgerId, lastDay(addMonths(first, 11)), today);
  const bills = events.filter(
    (event) =>
      money(event.amount).isNegative() && !event.isContribution && event.day >= `${first}-01`,
  );
  const total = (month: string, isYearly: boolean) =>
    toMoneyString(
      bills
        .filter((event) => event.day.startsWith(month) && event.isYearly === isYearly)
        .reduce((acc, event) => acc.plus(money(event.amount).abs()), new Decimal(0)),
    );
  return {
    months: Array.from({ length: 12 }, (_, index) => {
      const month = addMonths(first, index);
      return { month, frequent: total(month, false), yearly: total(month, true) };
    }),
    yearly: bills
      .filter((event) => event.isYearly)
      .map((event) => ({ name: event.label, day: event.day, amount: positive(event.amount) })),
  };
}

const FIXED_CADENCE: Cadence = "monthly";

/**
 * "És un rebut fix": the movement starts a recurrent, monthly until somebody
 * says otherwise in Recurrents. The movement itself is not touched.
 */
export async function makeFixed(ledgerId: number, transactionId: number): Promise<string> {
  const [movement] = await db
    .select({
      day: transactions.bookingDate,
      amount: transactions.amount,
      categoryId: transactions.categoryId,
      merchantId: transactions.merchantId,
      merchant: merchantLabel,
      seriesId: recurringOccurrences.seriesId,
    })
    .from(transactions)
    .innerJoin(merchants, eq(merchants.id, transactions.merchantId))
    .leftJoin(recurringOccurrences, eq(recurringOccurrences.transactionId, transactions.id))
    .where(
      and(
        eq(transactions.id, transactionId),
        countableTransactions({ workspaces: ledgerId, onlyExpenses: true }),
        isNotNull(transactions.merchantId),
      ),
    )
    .limit(1);
  if (!movement) throw new NotFoundError("Aquest rebut no existeix");
  if (movement.categoryId === null) {
    throw new ConflictError("Abans cal posar-li una categoria");
  }
  if (movement.seriesId !== null) throw new ConflictError("Aquest rebut ja és un recurrent");

  const id = await createSeriesManual(ledgerId, {
    label: movement.merchant,
    categoryId: movement.categoryId,
    merchantId: movement.merchantId,
    cadence: FIXED_CADENCE,
    expectedAmount: movement.amount,
    nextExpectedDate: movement.day,
  });
  await recordArrival(await seriesInWorkspace(id, ledgerId), transactionId);
  return movement.merchant;
}
