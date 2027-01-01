/**
 * Query of the recurring series, for the screen.
 */

import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  categories,
  recurringOccurrences,
  recurringSeries,
  transactions,
  type AmountMode,
  type Cadence,
  type SeriesStatus,
} from "../db/schema/index.ts";
import { NotFoundError } from "../lib/http.ts";
import { daysBetween } from "../lib/time.ts";
import { money, toMoneyString, type MoneyString } from "../lib/money.ts";
import { parseDescription } from "./concept.ts";
import { isByAmount } from "./recurring-amount.ts";
import { isContribution, monthlyCost, ON_TIME_MARGIN_DAYS } from "./recurring.ts";

export interface SeriesView {
  id: number;
  label: string;
  categoryId: number;
  categoryName: string | null;
  categoryColor: string | null;
  cadence: Cadence;
  expectedAmount: MoneyString;
  amountTolerance: MoneyString;
  amountMode: AmountMode;
  intervalDays: number;
  monthlyCost: MoneyString;
  confidence: number;
  occurrencesCount: number;
  firstSeenDate: string;
  lastSeenDate: string;
  nextExpectedDate: string | null;
  status: SeriesStatus;
  includeInForecast: boolean;
  /** It comes from another workspace, or goes to one. */
  isContribution: boolean;
  /** It follows only the charges of an amount like its own. */
  byAmount: boolean;
}

/** A real transaction linked to a series (already masked). */
export interface OccurrenceView {
  transactionId: number;
  bookingDate: string;
  description: string;
  amount: MoneyString;
}

function toView(
  series: typeof recurringSeries.$inferSelect,
  categoryName: string | null,
  categoryColor: string | null,
): SeriesView {
  return {
    id: series.id,
    label: series.label,
    categoryId: series.categoryId,
    categoryName,
    categoryColor,
    cadence: series.cadence,
    expectedAmount: series.expectedAmount,
    amountTolerance: series.amountTolerance,
    amountMode: series.amountMode,
    intervalDays: series.intervalDays,
    monthlyCost: toMoneyString(monthlyCost(series.expectedAmount, series.intervalDays)),
    confidence: series.confidence,
    occurrencesCount: series.occurrencesCount,
    firstSeenDate: series.firstSeenDate,
    lastSeenDate: series.lastSeenDate,
    nextExpectedDate: series.nextExpectedDate,
    status: series.status,
    includeInForecast: series.includeInForecast,
    isContribution: isContribution(series),
    byAmount: isByAmount(series.signature),
  };
}

export async function listSeries(
  ledgerId: number,
  options: { statuses?: SeriesStatus[]; includeFinished?: boolean } = {},
): Promise<SeriesView[]> {
  const parts = [eq(recurringSeries.ledgerId, ledgerId)];
  if (options.statuses && options.statuses.length > 0) {
    parts.push(inArray(recurringSeries.status, options.statuses));
  } else if (!options.includeFinished) {
    parts.push(ne(recurringSeries.status, "ended"));
    parts.push(ne(recurringSeries.status, "dismissed"));
  }

  const rows = await db
    .select({
      series: recurringSeries,
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(recurringSeries)
    .innerJoin(categories, eq(categories.id, recurringSeries.categoryId))
    .where(and(...parts))
    .orderBy(asc(recurringSeries.nextExpectedDate), asc(recurringSeries.label));

  return rows.map(({ series, categoryName, categoryColor }) =>
    toView(series, categoryName, categoryColor),
  );
}

export async function seriesInWorkspace(id: number, ledgerId: number) {
  const [series] = await db
    .select()
    .from(recurringSeries)
    .where(and(eq(recurringSeries.id, id), eq(recurringSeries.ledgerId, ledgerId)))
    .limit(1);
  if (!series) throw new NotFoundError("Aquesta sèrie no existeix");
  return series;
}

export async function seriesView(id: number, ledgerId: number): Promise<SeriesView> {
  const [row] = await db
    .select({
      series: recurringSeries,
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(recurringSeries)
    .innerJoin(categories, eq(categories.id, recurringSeries.categoryId))
    .where(and(eq(recurringSeries.id, id), eq(recurringSeries.ledgerId, ledgerId)))
    .limit(1);
  if (!row) throw new NotFoundError("Aquesta sèrie no existeix");
  return toView(row.series, row.categoryName, row.categoryColor);
}

/**
 * The bank transactions linked to the series. It checks the workspace and
 * applies the concept masking (the alias if there is one).
 */
export async function seriesOccurrences(
  seriesId: number,
  ledgerId: number,
): Promise<OccurrenceView[]> {
  await seriesInWorkspace(seriesId, ledgerId);

  const rows = await db
    .select({
      transactionId: transactions.id,
      bookingDate: transactions.bookingDate,
      description: transactions.description,
      displayDescription: transactions.displayDescription,
      amount: transactions.amount,
    })
    .from(recurringOccurrences)
    .innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
    .where(
      and(eq(recurringOccurrences.seriesId, seriesId), eq(transactions.ledgerId, ledgerId)),
    )
    .orderBy(desc(transactions.bookingDate), desc(transactions.id));

  return rows.map((f) => {
    const masked = f.displayDescription !== null && f.displayDescription !== "";
    return {
      transactionId: f.transactionId,
      bookingDate: f.bookingDate,
      description: masked
        ? (f.displayDescription ?? "")
        : parseDescription(f.description).title,
      amount: f.amount,
    };
  });
}

/** One real charge of a series, with how late it came. */
export interface ChargeView {
  transactionId: number;
  day: string;
  amount: MoneyString;
  daysLate: number;
  late: boolean;
}

/** What the screen shows of a series' past: the last six charges and the usual day. */
export interface SeriesHistory {
  charges: ChargeView[];
  /** Day of the month it usually lands on; null for weekly and biweekly series. */
  usualDay: number | null;
}

const HISTORY_LENGTH = 6;

function dayOfMonth(day: string): number {
  return Number(day.slice(8, 10));
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

function inMonth(year: number, month: number, dayNumber: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(dayNumber, last);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * How many days after its usual date each charge came (0 when on time or
 * early). Monthly and longer series are measured against their usual day of
 * the month; weekly ones against the previous charge plus the interval.
 * `days` is oldest first.
 */
export function chargeLateness(
  days: string[],
  cadence: Cadence,
  intervalDays: number,
): number[] {
  if (cadence === "weekly" || cadence === "biweekly") {
    return days.map((day, index) => {
      const previous = days[index - 1];
      return previous === undefined
        ? 0
        : Math.max(0, daysBetween(previous, day) - intervalDays);
    });
  }

  const usual = median(days.map(dayOfMonth));
  return days.map((day) => {
    const year = Number(day.slice(0, 4));
    const month = Number(day.slice(5, 7));
    let nearest = Number.POSITIVE_INFINITY;
    for (const shift of [-1, 0, 1]) {
      const target = new Date(Date.UTC(year, month - 1 + shift, 1));
      const due = inMonth(target.getUTCFullYear(), target.getUTCMonth() + 1, usual);
      const diff = daysBetween(due, day);
      if (Math.abs(diff) < Math.abs(nearest)) nearest = diff;
    }
    return Math.max(0, nearest);
  });
}

export function usualDayOf(days: string[], cadence: Cadence): number | null {
  if (cadence === "weekly" || cadence === "biweekly" || days.length === 0) return null;
  return median(days.map(dayOfMonth));
}

/** The last six charges of each series, newest first, in one query. */
export async function seriesHistories(
  ledgerId: number,
  series: Pick<SeriesView, "id" | "cadence" | "intervalDays">[],
): Promise<Map<number, SeriesHistory>> {
  const result = new Map<number, SeriesHistory>();
  if (series.length === 0) return result;

  const rows = await db
    .select({
      seriesId: recurringOccurrences.seriesId,
      transactionId: transactions.id,
      day: transactions.bookingDate,
      amount: transactions.amount,
    })
    .from(recurringOccurrences)
    .innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
    .where(
      and(
        inArray(
          recurringOccurrences.seriesId,
          series.map((item) => item.id),
        ),
        eq(transactions.ledgerId, ledgerId),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));

  for (const item of series) {
    const own = rows.filter((row) => row.seriesId === item.id);
    const late = chargeLateness(
      own.map((row) => row.day),
      item.cadence,
      item.intervalDays,
    );
    const charges = own
      .map((row, index): ChargeView => {
        const daysLate = late[index] ?? 0;
        return {
          transactionId: row.transactionId,
          day: row.day,
          amount: row.amount,
          daysLate,
          late: daysLate >= ON_TIME_MARGIN_DAYS,
        };
      })
      .slice(-HISTORY_LENGTH)
      .toReversed();
    result.set(item.id, {
      charges,
      usualDay: usualDayOf(
        own.map((row) => row.day),
        item.cadence,
      ),
    });
  }

  return result;
}

/** What comes in and goes out each month, from the series that are in the forecast. */
export function monthlyNet(series: SeriesView[]): {
  income: MoneyString;
  expense: MoneyString;
  net: MoneyString;
} {
  let income = money(0);
  let expense = money(0);
  for (const item of series) {
    if (item.status !== "active" || !item.includeInForecast) continue;
    const cost = money(item.monthlyCost);
    if (cost.isPositive()) income = income.plus(cost);
    else expense = expense.plus(cost);
  }
  return {
    income: toMoneyString(income),
    expense: toMoneyString(expense),
    net: toMoneyString(income.plus(expense)),
  };
}
