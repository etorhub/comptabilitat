/**
 * Detection of expected direct debits (schedules).
 *
 * The detector looks at the categorized history and **only proposes** series
 * (`status: suggested`). The person confirms or dismisses them at
 * `/recurrents`. The forecast only looks at the `active` ones with
 * `include_in_forecast`.
 *
 * It groups by category + merchant + direction. It needs ≥3 occurrences at
 * regular intervals (or an already existing active/suggested series refreshed).
 *
 * What crosses to or from another workspace is a series too: it is not income
 * nor spending, but one workspace lives on it and the other one pays it. Those
 * group by the workspace at the other end, whoever the bank says it is.
 *
 * A confirmed series can be followed by amount (`recurring-amount.ts`), and then
 * one merchant can have several.
 */

import { and, asc, count, desc, eq, inArray, isNotNull, max, ne, sql } from "drizzle-orm";

import { countableTransactions } from "./filters.ts";
import { db, type Transactor } from "../db/client.ts";
import {
  CADENCE_DAYS,
  merchants,
  recurringOccurrences,
  recurringSeries,
  transactions,
  type AmountMode,
  type Cadence,
  type RecurringSeries,
} from "../db/schema/index.ts";
import { ConflictError, NotFoundError } from "../lib/http.ts";
import { addDays, daysBetween, todayLocal } from "../lib/time.ts";
import { Decimal, money, toMoneyString, type MoneyString } from "../lib/money.ts";
import { createAlert, resolveAlert, stillWaiting } from "./alerts.ts";
import { categoryInWorkspace } from "./categories.ts";
import { seriesOfClosedAccounts } from "./connections.ts";
import {
  claim,
  groupOf,
  isByAmount,
  signatureByAmount,
  type Charged,
  type Claimant,
} from "./recurring-amount.ts";
import { followedUtilities } from "./utilities.ts";

const CADENCE_TOLERANCE_DAYS: Record<Cadence, number> = {
  weekly: 2,
  biweekly: 3,
  monthly: 6,
  bimonthly: 8,
  quarterly: 12,
  semiannual: 20,
  annual: 30,
};

const MIN_OCCURRENCES = 3;
const MISSING_GRACE_DAYS = 3;
/** A charge that departs from the expected amount by more than this share raises an alert. */
const AMOUNT_CHANGE_SHARE = new Decimal("0.20");
const HISTORY_MONTHS = 18;
const MIN_REGULARITY = 0.6;
/** Windows for `amount_mode: average`. */
const AVERAGE_MONTHS = 6;
/** The same window for a monthly bill, in charges. */
export const AVERAGE_CHARGES = AVERAGE_MONTHS;
/** Days either side of the usual day that still count as on time. */
export const ON_TIME_MARGIN_DAYS = 3;

export interface RecurringStats {
  createdRows: number;
  updatedRows: number;
  finished: number;
  alertList: number;
}

export function summaryRecurring(s: RecurringStats): string {
  return `recurrents: ${s.createdRows} noves, ${s.updatedRows} actualitzades, ${s.finished} finalitzades, ${s.alertList} avisos`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] as number;
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function medianAmount(values: string[]): Decimal {
  if (values.length === 0) return new Decimal(0);
  const sorted = values.map((v) => new Decimal(v)).toSorted((a, b) => a.comparedTo(b));
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] as Decimal;
  return (sorted[mid - 1] as Decimal).plus(sorted[mid] as Decimal).dividedBy(2);
}

function nextCadenceMonth(intervalDays: number): Cadence | null {
  for (const cadence of Object.keys(CADENCE_DAYS) as Cadence[]) {
    if (Math.abs(intervalDays - CADENCE_DAYS[cadence]) <= CADENCE_TOLERANCE_DAYS[cadence]) {
      return cadence;
    }
  }
  return null;
}

function regularity(intervals: number[], expected: number, tolerance: number): number {
  if (intervals.length === 0) return 0;
  const good = intervals.filter((v) => Math.abs(v - expected) <= tolerance).length;
  return good / intervals.length;
}

/** How often these days come, oldest first. Null when there is no clear pattern. */
export function cadenceOf(days: string[]): Cadence | null {
  const intervals = days
    .slice(1)
    .map((day, index) => daysBetween(days[index] as string, day))
    .filter((interval) => interval > 0);
  if (intervals.length === 0) return null;
  const cadence = nextCadenceMonth(median(intervals));
  if (cadence === null) return null;
  const regular = regularity(intervals, CADENCE_DAYS[cadence], CADENCE_TOLERANCE_DAYS[cadence]);
  return regular < MIN_REGULARITY ? null : cadence;
}

interface TransactionSeries {
  id: number;
  bookingDate: string;
  amount: string;
  categoryId: number;
  merchantId: number | null;
  merchantDisplay: string | null;
  normalizedDescription: string;
  description: string;
  displayDescription: string | null;
  /** The workspace at the other end, when it is a transfer with one. */
  otherLedgerId: number | null;
}

const CONTRIBUTION = "t|";

/** The series follows a transfer with another workspace. */
export function isContribution(series: Pick<RecurringSeries, "signature">): boolean {
  return series.signature.startsWith(CONTRIBUTION);
}

function signature(m: TransactionSeries): string {
  const counterparty = m.merchantId !== null ? `m${m.merchantId}` : "-";
  const sentit = money(m.amount).isPositive() ? "in" : "out";
  if (m.otherLedgerId !== null) return `${CONTRIBUTION}e${m.otherLedgerId}|${sentit}`;
  return `c${m.categoryId}|${counterparty}|${sentit}`;
}

function seriesLabel(m: TransactionSeries): string {
  if (m.displayDescription) return m.displayDescription;
  if (m.merchantDisplay) return m.merchantDisplay;
  return m.normalizedDescription || m.description.slice(0, 80);
}

export function amountToleranceFor(expectedAmount: Decimal): Decimal {
  return Decimal.max(expectedAmount.abs().times("0.10"), new Decimal("1.00")).toDecimalPlaces(
    2,
  );
}

/**
 * Proposes or refreshes series from the categorized history.
 *
 * - New series → `suggested`, out of the forecast until it is confirmed.
 * - Existing `suggested` → refreshes cadence/amount/dates.
 * - `active` → refreshes dates and occurrences; the amount only if `average`.
 * - `dismissed` / `ended` → not touched. `restoreSeries` brings a dismissed one back.
 */
export async function detectRecurring(ledgerId: number): Promise<RecurringStats> {
  const stats: RecurringStats = {
    createdRows: 0,
    updatedRows: 0,
    finished: 0,
    alertList: 0,
  };

  const groups = await groupedHistory(ledgerId);
  const utilities = await followedUtilities(ledgerId, todayLocal());
  const followed = new Set(utilities.map(({ categoryId }) => categoryId));

  for (const [key, items] of groups) {
    await evaluateGroup(ledgerId, key, items, stats, followed);
  }

  return stats;
}

/**
 * The categorized history, oldest first, by the signature of the series it
 * belongs to. A series followed by amount has its own, and the group keeps the
 * rest.
 */
async function groupedHistory(ledgerId: number): Promise<Map<string, TransactionSeries[]>> {
  const groups = await historyByGroup(ledgerId);
  const claimants = Map.groupBy(await seriesByAmount(ledgerId), ({ key }) => groupOf(key));
  for (const [group, own] of claimants) {
    const { taken, rest } = claim(groups.get(group) ?? [], own);
    if (rest.length > 0) groups.set(group, rest);
    else groups.delete(group);
    for (const [key, items] of taken) if (items.length > 0) groups.set(key, items);
  }
  return groups;
}

/** The series that are followed by amount, whatever their status, with their charges. */
async function seriesByAmount(ledgerId: number): Promise<Claimant<string>[]> {
  const rows = (
    await db
      .select({
        id: recurringSeries.id,
        key: recurringSeries.signature,
        expected: recurringSeries.expectedAmount,
      })
      .from(recurringSeries)
      .where(eq(recurringSeries.ledgerId, ledgerId))
  ).filter(({ key }) => isByAmount(key));
  const charges = await chargesOfSeries(rows.map(({ id }) => id));
  return rows.map(({ id, ...row }) => ({ ...row, charges: charges.get(id) ?? [] }));
}

export async function chargesOfSeries(seriesIds: number[]): Promise<Map<number, Charged[]>> {
  if (seriesIds.length === 0) return new Map();
  const rows = await db
    .select({
      seriesId: recurringOccurrences.seriesId,
      id: recurringOccurrences.transactionId,
      bookingDate: recurringOccurrences.occurredOn,
      amount: recurringOccurrences.amount,
    })
    .from(recurringOccurrences)
    .where(inArray(recurringOccurrences.seriesId, seriesIds));
  return Map.groupBy(rows, ({ seriesId }) => seriesId);
}

async function historyByGroup(ledgerId: number): Promise<Map<string, TransactionSeries[]>> {
  const des = addDays(todayLocal(), -HISTORY_MONTHS * 31);

  const transactionList = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amount: transactions.amount,
      categoryId: transactions.categoryId,
      merchantId: transactions.merchantId,
      merchantDisplay: merchants.displayName,
      normalizedDescription: transactions.normalizedDescription,
      description: transactions.description,
      displayDescription: transactions.displayDescription,
      otherLedgerId: sql<number | null>`(
        select altre.ledger_id from transactions as altre
        where altre.transfer_group_id = ${transactions.transferGroupId}
          and altre.ledger_id <> ${transactions.ledgerId}
        limit 1
      )`,
    })
    .from(transactions)
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .where(
      and(
        countableTransactions({ workspaces: ledgerId, des, crossWorkspace: true }),
        isNotNull(transactions.categoryId),
      ),
    )
    .orderBy(asc(transactions.bookingDate));

  const groups = new Map<string, TransactionSeries[]>();
  for (const transaction of transactionList) {
    if (transaction.categoryId === null) continue;
    const row: TransactionSeries = { ...transaction, categoryId: transaction.categoryId };
    const key = signature(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

async function evaluateGroup(
  ledgerId: number,
  key: string,
  items: TransactionSeries[],
  stats: RecurringStats,
  /** Categories whose bills are compared in Subministraments. */
  followed: Set<number>,
): Promise<void> {
  const [known] = await db
    .select()
    .from(recurringSeries)
    .where(and(eq(recurringSeries.ledgerId, ledgerId), eq(recurringSeries.signature, key)))
    .limit(1);
  const existing = known ?? (await adoptSeries(ledgerId, key, items));

  if (existing && (existing.status === "dismissed" || existing.status === "ended")) {
    return;
  }

  const dates = items.map((i) => i.bookingDate);
  const intervals: number[] = [];
  for (let i = 1; i < dates.length; i += 1) {
    const days = daysBetween(dates[i - 1] as string, dates[i] as string);
    if (days > 0) intervals.push(days);
  }

  // Active series: refreshed with the cadence it already has (no need to re-detect).
  if (existing?.status === "active") {
    const last = items[items.length - 1] as TransactionSeries;
    const lastDate = await refreshActive(existing, items);

    stats.updatedRows += 1;

    if (followed.has(last.categoryId) && money(last.amount).isNegative()) {
      // `utility-alerts.ts` says when one of these shoots up.
      await resolveAlert(`amount-change:${existing.id}`);
    } else if (
      existing.amountMode === "exact" &&
      money(last.amount)
        .minus(money(existing.expectedAmount))
        .abs()
        .gt(money(existing.expectedAmount).abs().times(AMOUNT_CHANGE_SHARE))
    ) {
      const goesUp = money(last.amount).abs().gt(money(existing.expectedAmount).abs());
      const written = await createAlert({
        type: "recurring_amount_change",
        ledgerId,
        dedupKey: `amount-change:${existing.id}`,
        title: `${existing.label}: l'import ${goesUp ? "puja" : "baixa"} a ${money(last.amount).abs().toFixed(2)} EUR`,
        body: `L'import habitual era de ${money(existing.expectedAmount).abs().toFixed(2)} EUR i l'últim rebut ha estat de ${money(last.amount).abs().toFixed(2)} EUR.`,
        severity: "warning",
        situation: { day: lastDate, amount: last.amount },
        payload: {
          series_id: existing.id,
          previous_amount: existing.expectedAmount,
          new_amount: last.amount,
          transaction_id: last.id,
        },
      });
      if (written?.created) stats.alertList += 1;
    }

    return;
  }

  // New or existing suggested: a minimum pattern is required.
  if (items.length < MIN_OCCURRENCES) return;
  if (intervals.length === 0) return;

  const intervalMedia = median(intervals);
  const found = nextCadenceMonth(intervalMedia);
  if (found === null) return;

  const tolerance = CADENCE_TOLERANCE_DAYS[found];
  const regular = regularity(intervals, CADENCE_DAYS[found], tolerance);
  if (regular < MIN_REGULARITY) return;

  const cadence = found;
  const roundedInterval = Math.round(intervalMedia);
  const confidence =
    Math.round(Math.min(1, regular * Math.min(1, items.length / 6)) * 100) / 100;
  const expectedAmount = medianAmount(items.map((i) => i.amount)).toDecimalPlaces(2);
  const amountTolerance = amountToleranceFor(expectedAmount);
  const lastDate = dates[dates.length - 1] as string;
  const nextExpected = addDays(lastDate, roundedInterval);
  const last = items[items.length - 1] as TransactionSeries;

  if (!existing) {
    const [created] = await db
      .insert(recurringSeries)
      .values({
        ledgerId,
        signature: key,
        label: seriesLabel(last),
        merchantId: last.merchantId,
        categoryId: last.categoryId,
        cadence: cadence,
        expectedAmount: toMoneyString(expectedAmount),
        amountTolerance: toMoneyString(amountTolerance),
        amountMode: "exact",
        intervalDays: roundedInterval,
        confidence: confidence,
        occurrencesCount: items.length,
        firstSeenDate: dates[0] as string,
        lastSeenDate: lastDate,
        nextExpectedDate: nextExpected,
        status: "suggested",
        includeInForecast: false,
      })
      .returning({ id: recurringSeries.id });

    if (!created) return;
    stats.createdRows += 1;
    await linkOccurrences(created.id, items);
    return;
  }

  // existing suggested
  await db
    .update(recurringSeries)
    .set({
      cadence: cadence,
      intervalDays: roundedInterval,
      confidence: confidence,
      occurrencesCount: items.length,
      lastSeenDate: lastDate,
      nextExpectedDate: nextExpected,
      merchantId: last.merchantId,
      expectedAmount: toMoneyString(expectedAmount),
      amountTolerance: toMoneyString(amountTolerance),
      ...(last.displayDescription ? { label: last.displayDescription } : {}),
    })
    .where(eq(recurringSeries.id, existing.id));

  stats.updatedRows += 1;
  await linkOccurrences(existing.id, items);
}

/**
 * Brings an active series up to date with its history: dates, occurrences and,
 * unless it is fixed, the amount. Returns the day of the last charge.
 */
async function refreshActive(
  series: RecurringSeries,
  items: TransactionSeries[],
): Promise<string> {
  const last = items[items.length - 1] as TransactionSeries;
  // A charge somebody linked by hand may be of another merchant or category,
  // so it is not in the group. It still is the last one.
  const linked = await lastLinked(series.id);
  const lastDate = linked !== null && linked > last.bookingDate ? linked : last.bookingDate;
  const expectedAmount =
    series.amountMode === "average"
      ? medianAmount(recentAmounts(items)).toDecimalPlaces(2)
      : series.amountMode === "last"
        ? money(last.amount)
        : money(series.expectedAmount);

  await db
    .update(recurringSeries)
    .set({
      occurrencesCount: items.length,
      lastSeenDate: lastDate,
      nextExpectedDate: addDays(lastDate, series.intervalDays),
      merchantId: last.merchantId,
      ...(series.amountMode !== "exact"
        ? {
            expectedAmount: toMoneyString(expectedAmount),
            amountTolerance: toMoneyString(amountToleranceFor(expectedAmount)),
          }
        : {}),
      ...(last.displayDescription ? { label: last.displayDescription } : {}),
    })
    .where(eq(recurringSeries.id, series.id));
  await linkOccurrences(series.id, items);
  return lastDate;
}

/**
 * The series that already followed these transfers before they were paired,
 * when they still looked like income or spending. It takes the new signature,
 * so nobody has to confirm it twice and the forecast does not count it twice.
 */
async function adoptSeries(
  ledgerId: number,
  key: string,
  items: TransactionSeries[],
): Promise<RecurringSeries | undefined> {
  if (!isContribution({ signature: key })) return undefined;

  const own = inArray(
    recurringOccurrences.transactionId,
    items.map((item) => item.id),
  );
  const [candidate] = await db
    .select({ id: recurringSeries.id })
    .from(recurringSeries)
    .innerJoin(recurringOccurrences, eq(recurringOccurrences.seriesId, recurringSeries.id))
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        inArray(recurringSeries.status, ["active", "suggested", "dismissed"]),
      ),
    )
    .groupBy(recurringSeries.id)
    // One odd pair does not take a series away from the merchant it follows.
    .having(sql`count(*) filter (where ${own}) * 2 > count(*)`)
    .orderBy(desc(count()))
    .limit(1);
  if (!candidate) return undefined;

  const [adopted] = await db
    .update(recurringSeries)
    .set({ signature: key })
    .where(eq(recurringSeries.id, candidate.id))
    .returning();
  return adopted;
}

function recentAmounts(items: TransactionSeries[]): string[] {
  const des = addDays(todayLocal(), -AVERAGE_MONTHS * 31);
  const recent = items.filter((i) => i.bookingDate >= des).map((i) => i.amount);
  return recent.length > 0 ? recent : items.map((i) => i.amount);
}

async function lastLinked(seriesId: number): Promise<string | null> {
  const [row] = await db
    .select({ day: max(recurringOccurrences.occurredOn) })
    .from(recurringOccurrences)
    .where(eq(recurringOccurrences.seriesId, seriesId));
  return row?.day ?? null;
}

/**
 * Links a movement the detector did not recognise as this series' bill, and
 * expects the next one an interval later. The movement itself is not touched.
 */
export async function recordArrival(
  series: RecurringSeries,
  transactionId: number,
): Promise<void> {
  const [movement] = await db
    .select({
      id: transactions.id,
      day: transactions.bookingDate,
      amount: transactions.amount,
      linkedTo: recurringOccurrences.seriesId,
    })
    .from(transactions)
    .leftJoin(recurringOccurrences, eq(recurringOccurrences.transactionId, transactions.id))
    .where(and(eq(transactions.id, transactionId), eq(transactions.ledgerId, series.ledgerId)))
    .limit(1);
  if (!movement) throw new NotFoundError("Aquest moviment no existeix");
  if (
    movement.linkedTo !== null ||
    money(movement.amount).isNegative() !== money(series.expectedAmount).isNegative()
  ) {
    throw new ConflictError("Aquest moviment no pot ser el d'aquest recurrent");
  }

  await db.transaction(async (tx) => {
    await tx.insert(recurringOccurrences).values({
      seriesId: series.id,
      transactionId: movement.id,
      occurredOn: movement.day,
      amount: movement.amount,
    });
    await tx
      .update(recurringSeries)
      .set({
        lastSeenDate: movement.day,
        nextExpectedDate: addDays(movement.day, series.intervalDays),
        occurrencesCount: series.occurrencesCount + 1,
      })
      .where(eq(recurringSeries.id, series.id));
  });
}

async function linkOccurrences(seriesId: number, items: TransactionSeries[]): Promise<void> {
  const known = new Set(
    (
      await db
        .select({ transactionId: recurringOccurrences.transactionId })
        .from(recurringOccurrences)
        .where(eq(recurringOccurrences.seriesId, seriesId))
    ).map((o) => o.transactionId),
  );

  const newOnes = items
    .filter((i) => !known.has(i.id))
    .map((i) => ({
      seriesId: seriesId,
      transactionId: i.id,
      occurredOn: i.bookingDate,
      amount: i.amount,
    }));

  if (newOnes.length > 0) {
    await db.insert(recurringOccurrences).values(newOnes).onConflictDoNothing();
  }
}

/**
 * Confirms a proposal: it becomes active and enters the forecast.
 */
export async function confirmSeries(
  seriesId: number,
  options: { cadence: Cadence; amountMode: AmountMode },
  connection: Transactor = db,
): Promise<void> {
  await connection
    .update(recurringSeries)
    .set({
      status: "active",
      includeInForecast: true,
      cadence: options.cadence,
      intervalDays: CADENCE_DAYS[options.cadence],
      amountMode: options.amountMode,
      confidence: 1,
    })
    .where(eq(recurringSeries.id, seriesId));
}

/** Dismisses a series: the detector will not create it again (same signature). */
export async function dismissSeries(
  seriesId: number,
  connection: Transactor = db,
): Promise<void> {
  await connection
    .update(recurringSeries)
    .set({ status: "dismissed", includeInForecast: false })
    .where(eq(recurringSeries.id, seriesId));
  await resolveSeriesAlerts(seriesId);
}

/**
 * Takes back a dismissal: the series is active again, with the cadence and the
 * amount it had. The detector skips dismissed series, so what came in meanwhile
 * is linked here; otherwise the next charge would be expected on a past date.
 */
export async function restoreSeries(series: RecurringSeries): Promise<void> {
  await db
    .update(recurringSeries)
    .set({ status: "active", includeInForecast: true, confidence: 1 })
    .where(eq(recurringSeries.id, series.id));
  const items = (await groupedHistory(series.ledgerId)).get(series.signature);
  if (items) await refreshActive(series, items);
}

/**
 * From now on the series follows only the charges of an amount like its own.
 * The others are let go, and count again as everyday spending. False, and
 * nothing changes, when no charge looks like it.
 */
export async function followByAmount(series: RecurringSeries): Promise<boolean> {
  if (isByAmount(series.signature)) return true;
  const items = (await groupedHistory(series.ledgerId)).get(series.signature) ?? [];
  const { taken, rest } = claim(items, [
    { key: series.id, expected: series.expectedAmount, charges: [] },
  ]);
  const own = taken.get(series.id) ?? [];
  if (own.length === 0) return false;

  await db.transaction(async (tx) => {
    await tx
      .update(recurringSeries)
      .set({ signature: signatureByAmount(series.signature, `s${series.id}`) })
      .where(eq(recurringSeries.id, series.id));
    if (rest.length === 0) return;
    await tx.delete(recurringOccurrences).where(
      and(
        eq(recurringOccurrences.seriesId, series.id),
        inArray(
          recurringOccurrences.transactionId,
          rest.map(({ id }) => id),
        ),
      ),
    );
  });
  await refreshActive(series, own);
  // It may have been about a charge that is no longer its own.
  await resolveAlert(`amount-change:${series.id}`);
  return true;
}

/** The series follows every charge of its merchant again. Only one of them can. */
export async function followAll(series: RecurringSeries): Promise<void> {
  if (!isByAmount(series.signature)) return;
  const group = groupOf(series.signature);
  const others = (
    await db
      .select({
        id: recurringSeries.id,
        signature: recurringSeries.signature,
        status: recurringSeries.status,
        label: recurringSeries.label,
      })
      .from(recurringSeries)
      .where(
        and(eq(recurringSeries.ledgerId, series.ledgerId), ne(recurringSeries.id, series.id)),
      )
  ).filter(({ signature: other }) => groupOf(other) === group);
  const active = others.find(({ status }) => status === "active");
  if (active) {
    throw new ConflictError(
      `«${active.label}» és del mateix comerç: cadascun segueix els seus`,
    );
  }

  await db.transaction(async (tx) => {
    // A proposal or a dismissal of the same charges: this one answers for them.
    if (others.length > 0) {
      await tx.delete(recurringSeries).where(
        inArray(
          recurringSeries.id,
          others.map(({ id }) => id),
        ),
      );
    }
    await tx
      .update(recurringSeries)
      .set({ signature: group })
      .where(eq(recurringSeries.id, series.id));
  });
  const items = (await groupedHistory(series.ledgerId)).get(group);
  if (items) await refreshActive(series, items);
}

async function resolveSeriesAlerts(seriesId: number): Promise<void> {
  await resolveAlert(`missing:${seriesId}`);
  await resolveAlert(`amount-change:${seriesId}`);
}

/**
 * The switch and "Pausa-ho": a series out of the forecast is also out of the
 * alerts, so what is paused stays quiet.
 */
export async function setSeriesInForecast(
  seriesId: number,
  include: boolean,
  connection: Transactor = db,
): Promise<void> {
  await connection
    .update(recurringSeries)
    .set({ includeInForecast: include })
    .where(eq(recurringSeries.id, seriesId));
  if (!include) await resolveSeriesAlerts(seriesId);
}

/** Frequency and how the amount is estimated, from the detail panel. */
export async function updateSeriesSettings(
  seriesId: number,
  options: { cadence: Cadence; amountMode: AmountMode },
  connection: Transactor = db,
): Promise<void> {
  const [series] = await connection
    .select({
      expectedAmount: recurringSeries.expectedAmount,
      cadence: recurringSeries.cadence,
    })
    .from(recurringSeries)
    .where(eq(recurringSeries.id, seriesId))
    .limit(1);
  if (!series) return;

  const amounts = await connection
    .select({ amount: recurringOccurrences.amount, day: transactions.bookingDate })
    .from(recurringOccurrences)
    .innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
    .where(eq(recurringOccurrences.seriesId, seriesId))
    .orderBy(desc(transactions.bookingDate), desc(transactions.id));

  let expected = money(series.expectedAmount);
  const latest = amounts[0];
  if (options.amountMode === "last" && latest) expected = money(latest.amount);
  if (options.amountMode === "average" && amounts.length > 0) {
    expected = medianAmount(
      amounts.slice(0, AVERAGE_MONTHS).map((a) => a.amount),
    ).toDecimalPlaces(2);
  }

  await connection
    .update(recurringSeries)
    .set({
      cadence: options.cadence,
      intervalDays: CADENCE_DAYS[options.cadence],
      amountMode: options.amountMode,
      expectedAmount: toMoneyString(expected),
      amountTolerance: toMoneyString(amountToleranceFor(expected)),
      // The detector would only move the date at night, and until then the
      // forecast would expect the next charge at the old rhythm. Without any
      // charge the date is the one somebody typed.
      ...(latest && options.cadence !== series.cadence
        ? { nextExpectedDate: addDays(latest.day, CADENCE_DAYS[options.cadence]) }
        : {}),
    })
    .where(eq(recurringSeries.id, seriesId));
}

export interface ManualSeriesData {
  label: string;
  categoryId: number;
  merchantId?: number | null;
  cadence: Cadence;
  /** Signed: positive = income, negative = expense. */
  expectedAmount: MoneyString;
  nextExpectedDate: string;
  /** The movements it starts from, oldest first. The caller links them. */
  charges?: { day: string }[];
  /**
   * It follows only the charges of its amount. `own` tells it apart in its
   * group, and `instead` is a series that is not confirmed and it replaces.
   */
  byAmount?: { own: string; instead: number | null };
}

/** The signature the detector gives to the movements of this category, merchant and direction. */
export function signatureOf(
  categoryId: number,
  merchantId: number | null,
  expectedAmount: MoneyString,
): string {
  return signature({
    id: 0,
    bookingDate: "",
    amount: expectedAmount,
    categoryId,
    merchantId,
    merchantDisplay: null,
    normalizedDescription: "",
    description: "",
    displayDescription: null,
    otherLedgerId: null,
  });
}

/**
 * Creates an active series by hand (or revives a dismissed one with the same
 * signature). If there is already an active or suggested one, 409.
 *
 * With `charges`, the series starts from movements somebody picked: only an
 * active one is a conflict, because picking the movement answers a proposal.
 */
export async function createSeriesManual(
  ledgerId: number,
  data: ManualSeriesData,
  connection: Transactor = db,
): Promise<number> {
  await categoryInWorkspace(data.categoryId, ledgerId);

  const expectedAmount = money(data.expectedAmount);
  if (expectedAmount.isZero()) {
    throw new ConflictError("L'import no pot ser zero");
  }

  const merchantId = data.merchantId ?? null;
  const group = signatureOf(data.categoryId, merchantId, data.expectedAmount);
  const seriesSignature = data.byAmount ? signatureByAmount(group, data.byAmount.own) : group;
  const charges = data.charges ?? [];
  const values = {
    signature: seriesSignature,
    label: data.label,
    merchantId,
    categoryId: data.categoryId,
    cadence: data.cadence,
    expectedAmount: toMoneyString(expectedAmount),
    amountTolerance: toMoneyString(amountToleranceFor(expectedAmount)),
    amountMode: "exact",
    intervalDays: CADENCE_DAYS[data.cadence],
    confidence: 1,
    occurrencesCount: charges.length,
    firstSeenDate: charges[0]?.day ?? data.nextExpectedDate,
    lastSeenDate: charges.at(-1)?.day ?? data.nextExpectedDate,
    nextExpectedDate: data.nextExpectedDate,
    status: "active",
    includeInForecast: true,
  } as const;

  const [existing] = await connection
    .select()
    .from(recurringSeries)
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        data.byAmount?.instead
          ? eq(recurringSeries.id, data.byAmount.instead)
          : eq(recurringSeries.signature, seriesSignature),
      ),
    )
    .limit(1);

  if (existing) {
    const taken =
      charges.length > 0 ? existing.status === "active" : existing.status !== "dismissed";
    if (taken) {
      throw new ConflictError("Ja hi ha una sèrie amb la mateixa categoria, comerç i sentit");
    }
    await connection
      .update(recurringSeries)
      .set(values)
      .where(eq(recurringSeries.id, existing.id));
    return existing.id;
  }

  const [created] = await connection
    .insert(recurringSeries)
    .values({ ledgerId, ...values })
    .returning({ id: recurringSeries.id });

  if (!created) throw new ConflictError("No s'ha pogut crear la serie");
  return created.id;
}

/** Changes the expected amount and pins it so the detector does not write it. */
export async function updateSeriesAmount(
  seriesId: number,
  expectedAmount: MoneyString,
  connection: Transactor = db,
): Promise<void> {
  const amount = money(expectedAmount);
  if (amount.isZero()) {
    throw new ConflictError("L'import no pot ser zero");
  }

  await connection
    .update(recurringSeries)
    .set({
      expectedAmount: toMoneyString(amount),
      amountTolerance: toMoneyString(amountToleranceFor(amount)),
      amountMode: "exact",
    })
    .where(eq(recurringSeries.id, seriesId));
}

/**
 * Warns about active direct debits that have not arrived when they should.
 *
 * After more than a whole period with no sign of it, the series is taken as
 * ended. Confirmed ones with `amount_mode: exact` do **not** end on their own
 * (the person wants them in the forecast); they only warn.
 */
export async function checkMissingBills(
  ledgerId: number,
  today = todayLocal(),
): Promise<number> {
  let created = 0;

  const dueSeries = await db
    .select({
      id: recurringSeries.id,
      label: recurringSeries.label,
      nextExpectedDate: recurringSeries.nextExpectedDate,
      intervalDays: recurringSeries.intervalDays,
      expectedAmount: recurringSeries.expectedAmount,
      amountMode: recurringSeries.amountMode,
      signature: recurringSeries.signature,
    })
    .from(recurringSeries)
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        eq(recurringSeries.status, "active"),
        eq(recurringSeries.includeInForecast, true),
        isNotNull(recurringSeries.nextExpectedDate),
      ),
    );

  const closed = await seriesOfClosedAccounts(ledgerId);

  for (const series of dueSeries) {
    if (closed.has(series.id)) {
      await resolveAlert(`missing:${series.id}`);
      continue;
    }

    const expected = series.nextExpectedDate;
    if (expected === null) continue;

    const daysLate = daysBetween(expected, today);
    if (daysLate < MISSING_GRACE_DAYS) {
      await resolveAlert(`missing:${series.id}`);
      continue;
    }
    if (await stillWaiting(`missing:${series.id}`, today)) continue;

    if (daysLate > series.intervalDays + MISSING_GRACE_DAYS) {
      // Confirmed exact ones stay active; average ones can end.
      if (series.amountMode === "exact") continue;

      await db
        .update(recurringSeries)
        .set({ status: "ended" })
        .where(eq(recurringSeries.id, series.id));
      await resolveAlert(`missing:${series.id}`);
      continue;
    }

    const income = money(series.expectedAmount).isPositive();
    const written = await createAlert({
      type: "recurring_missing",
      ledgerId,
      dedupKey: `missing:${series.id}`,
      title: isContribution(series)
        ? `${series.label}: encara no consta l'aportació prevista`
        : income
          ? `${series.label}: no ha arribat l'ingrés previst`
          : `${series.label}: no ha arribat el rebut previst`,
      body: `S'esperava un import aproximat de ${money(series.expectedAmount).abs().toFixed(2)} EUR i encara no consta.`,
      severity: "info",
      situation: { day: expected, amount: series.expectedAmount },
      payload: { series_id: series.id, expected_date: expected },
    });
    if (written?.created) created += 1;
  }

  return created;
}

/** Monthly cost of a series: the amount spread over its interval. */
export function monthlyCost(expectedAmount: string, intervalDays: number): Decimal {
  return money(expectedAmount)
    .times(30)
    .dividedBy(intervalDays || 30);
}
