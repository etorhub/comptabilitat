/**
 * Avisos as an inbox: what waits in one espai, and the answers to it.
 *
 * One row per situation is `alerts.ts`'s job. Here the rows of missing bills
 * are read as one group, and an answer changes both the alert and the series
 * behind it. Nothing here sends mail or clears `notifiedAt`.
 */

import { and, desc, eq, gte, inArray } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  alerts,
  recurringSeries,
  type Alert,
  type AlertSeverity,
  type AlertStatus,
} from "../db/schema/index.ts";
import { ConflictError, NotFoundError } from "../lib/http.ts";
import { Decimal, money, type MoneyString } from "../lib/money.ts";
import { addDays, localDateOf, todayLocal } from "../lib/time.ts";
import { resolveAlert } from "./alerts.ts";
import { isContribution, recordArrival, updateSeriesAmount } from "./recurring.ts";
import { listTransactions, type TransactionView } from "./transactions.ts";

export type AlertView = "pendents" | "tots" | "descartats";

const STATUSES: Record<AlertView, AlertStatus[]> = {
  pendents: ["new", "read"],
  tots: ["new", "read", "dismissed", "resolved"],
  descartats: ["dismissed"],
};

const URGENCY: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };

/** How long "Espera una setmana més" keeps a missing bill quiet. */
const WAIT_DAYS = 7;
/** A bill that did arrive may have come some days before it was expected. */
const EARLY_DAYS = 15;
const CANDIDATES = 6;

export interface InboxSeries {
  label: string;
  expectedAmount: MoneyString;
  active: boolean;
  inForecast: boolean;
}

export interface InboxAlert {
  alert: Alert;
  /** The recurrent it is about, when it is about one that still exists. */
  series: InboxSeries | null;
  /** First day of this episode. */
  since: string;
  /** Last day the numbers changed, when that is not the first one. */
  updated: string | null;
  /** What it said before, oldest first: a day, or an amount if only that moved. */
  before: { day: string | null; amount: MoneyString | null }[];
  /** Set by "Espera una setmana més": the day it comes back. */
  waitUntil: string | null;
}

const text = (value: unknown) => (typeof value === "string" ? value : null);

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function seriesIdOf(alert: Alert): number | null {
  const id = alert.payload.series_id;
  return typeof id === "number" ? id : null;
}

/** The story of the current episode, out of the snapshots `alerts.ts` keeps. */
export function episodeOf(
  alert: Alert,
): Pick<InboxAlert, "since" | "updated" | "before" | "waitUntil"> {
  const all = Array.isArray(alert.payload.history) ? alert.payload.history.map(record) : [];
  // Coming back after being resolved leaves a `resolved` snapshot behind.
  const start = all.findLastIndex((entry) => entry.status === "resolved");
  const dayOf = (entry: Record<string, unknown> | undefined) => {
    const at = text(entry?.at);
    return at === null ? null : localDateOf(new Date(at));
  };
  const since = dayOf(all[start]) ?? localDateOf(alert.createdAt);

  const now = record(alert.payload.situation);
  const seen = new Set([`${text(now.day)}|${text(now.amount)}`]);
  const before: InboxAlert["before"] = [];
  let updated: string | null = null;
  for (const entry of all.slice(start + 1)) {
    const day = text(entry.day);
    const amount = text(entry.amount);
    const key = `${day}|${amount}`;
    if (seen.has(key)) continue;
    seen.add(key);
    updated = dayOf(entry);
    before.push({ day: day === text(now.day) ? null : day, amount });
  }
  return {
    since,
    updated: updated === since ? null : updated,
    before,
    waitUntil: text(alert.payload.wait_until),
  };
}

async function withSeries(ledgerId: number, rows: Alert[]): Promise<InboxAlert[]> {
  const ids = rows.map(seriesIdOf).filter((id) => id !== null);
  const found =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(recurringSeries)
          .where(and(eq(recurringSeries.ledgerId, ledgerId), inArray(recurringSeries.id, ids)));

  return rows.map((alert) => {
    const series = found.find((row) => row.id === seriesIdOf(alert));
    return {
      alert,
      series: series
        ? {
            label: series.label,
            expectedAmount: series.expectedAmount,
            active: series.status === "active",
            inForecast: series.includeInForecast,
          }
        : null,
      ...episodeOf(alert),
    };
  });
}

/** One alert as the inbox shows it. The caller has checked its espai. */
export async function inboxItem(alert: Alert): Promise<InboxAlert> {
  const [item] = await withSeries(alert.ledgerId ?? 0, [alert]);
  if (!item) throw new NotFoundError("Aquest avís no existeix");
  return item;
}

export async function inbox(
  ledgerId: number,
  view: AlertView,
  limit: number,
): Promise<InboxAlert[]> {
  const rows = await db
    .select()
    .from(alerts)
    .where(and(eq(alerts.ledgerId, ledgerId), inArray(alerts.status, STATUSES[view])))
    .orderBy(desc(alerts.createdAt), desc(alerts.id))
    .limit(limit);
  // What waits is read by urgency; what has passed, by date.
  const sorted =
    view === "pendents"
      ? rows.toSorted((a, b) => URGENCY[a.severity] - URGENCY[b.severity])
      : rows;
  return withSeries(ledgerId, sorted);
}

/** Every alert still waiting, read or not. The tab says this number. */
export async function countPending(ledgerId: number): Promise<number> {
  return db.$count(
    alerts,
    and(eq(alerts.ledgerId, ledgerId), inArray(alerts.status, STATUSES.pendents)),
  );
}

/** What stopped being a problem in the last seven days, newest first. */
export async function resolvedThisWeek(ledgerId: number): Promise<InboxAlert[]> {
  const from = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const rows = await db
    .select()
    .from(alerts)
    .where(
      and(
        eq(alerts.ledgerId, ledgerId),
        eq(alerts.status, "resolved"),
        gte(alerts.updatedAt, from),
      ),
    )
    .orderBy(desc(alerts.updatedAt))
    .limit(6);
  return withSeries(ledgerId, rows);
}

/** An alert of this espai, or the 404 of one that does not exist. */
export async function alertInWorkspace(id: number, ledgerId: number): Promise<Alert> {
  const [alert] = await db
    .select()
    .from(alerts)
    .where(and(eq(alerts.id, id), eq(alerts.ledgerId, ledgerId)))
    .limit(1);
  if (!alert) throw new NotFoundError("Aquest avís no existeix");
  return alert;
}

/** The series behind an alert that still waits for an answer. */
async function pendingSeries(alert: Alert, type: Alert["type"], ledgerId: number) {
  const seriesId = seriesIdOf(alert);
  const waiting = alert.status === "new" || alert.status === "read";
  if (alert.type !== type || !waiting || seriesId === null) {
    throw new ConflictError("Aquest avís ja no espera cap resposta");
  }
  const [series] = await db
    .select()
    .from(recurringSeries)
    .where(and(eq(recurringSeries.id, seriesId), eq(recurringSeries.ledgerId, ledgerId)))
    .limit(1);
  if (!series) throw new ConflictError("Aquest recurrent ja no existeix");
  return series;
}

export async function markRead(alert: Alert): Promise<void> {
  if (alert.status !== "new") return;
  await db.update(alerts).set({ status: "read" }).where(eq(alerts.id, alert.id));
}

export async function dismissAlert(alert: Alert): Promise<void> {
  await db.update(alerts).set({ status: "dismissed" }).where(eq(alerts.id, alert.id));
}

/** "Descarta'ls tots": the missing bills that still wait, and nothing else. */
export async function dismissMissing(ledgerId: number): Promise<void> {
  await db
    .update(alerts)
    .set({ status: "dismissed" })
    .where(
      and(
        eq(alerts.ledgerId, ledgerId),
        eq(alerts.type, "recurring_missing"),
        inArray(alerts.status, STATUSES.pendents),
      ),
    );
}

/** "És el nou import": the recurrent, and with it the forecast, expect it from now on. */
export async function acceptNewAmount(alert: Alert, ledgerId: number): Promise<void> {
  const series = await pendingSeries(alert, "recurring_amount_change", ledgerId);
  const amount = text(alert.payload.new_amount);
  if (amount === null) throw new ConflictError("Aquest avís no diu cap import nou");
  await updateSeriesAmount(series.id, amount);
  await resolveAlert(alert.dedupKey);
}

/** "És puntual": the recurrent keeps its amount and the alert is over. */
export async function keepAmount(alert: Alert, ledgerId: number): Promise<void> {
  await pendingSeries(alert, "recurring_amount_change", ledgerId);
  await dismissAlert(alert);
}

/** "Ja no és recurrent" acts on this series. */
export async function missingSeriesId(alert: Alert, ledgerId: number): Promise<number> {
  return (await pendingSeries(alert, "recurring_missing", ledgerId)).id;
}

/**
 * "Espera una setmana més": out of the list until that day. `checkMissingBills`
 * brings it back, and it does not mail again what was already mailed.
 */
export async function waitForBill(alert: Alert, ledgerId: number): Promise<string> {
  await pendingSeries(alert, "recurring_missing", ledgerId);
  const until = addDays(todayLocal(), WAIT_DAYS);
  await db
    .update(alerts)
    .set({ status: "dismissed", payload: { ...alert.payload, wait_until: until } })
    .where(eq(alerts.id, alert.id));
  return until;
}

/** The movements that could be the bill: same direction, no series of their own. */
export async function arrivalCandidates(
  alert: Alert,
  ledgerId: number,
): Promise<TransactionView[]> {
  const series = await pendingSeries(alert, "recurring_missing", ledgerId);
  const expected = money(series.expectedAmount);
  const { items } = await listTransactions(ledgerId, {
    accountId: null,
    dateFrom: addDays(series.nextExpectedDate ?? todayLocal(), -EARLY_DAYS),
    dateTo: todayLocal(),
    categoryIds: [],
    merchantId: null,
    search: "",
    tag: null,
    operationType: [],
    cards: [],
    onlyReview: false,
    onlyUnclassified: false,
    includeTransfers: isContribution(series),
    limit: 200,
    offset: 0,
  });
  const distance = (item: TransactionView) => money(item.amount).minus(expected).abs();
  return items
    .filter(
      (item) =>
        item.status === "booked" &&
        item.seriesId === null &&
        money(item.amount).isNegative() === expected.isNegative(),
    )
    .toSorted((a, b) => Decimal.sign(distance(a).minus(distance(b))))
    .slice(0, CANDIDATES);
}

/** "Ja ha arribat…": this movement is the bill. */
export async function billArrived(
  alert: Alert,
  ledgerId: number,
  transactionId: number,
): Promise<void> {
  const series = await pendingSeries(alert, "recurring_missing", ledgerId);
  await recordArrival(series, transactionId);
  await resolveAlert(alert.dedupKey);
}
