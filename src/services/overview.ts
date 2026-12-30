/**
 * What Inici says about every espai a person can open.
 *
 * It never decides who sees what: the caller passes the espais that person has
 * access to (`myWorkspaces`), and nothing here looks at any other.
 */

import { and, asc, count, eq, inArray, isNotNull, max, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  accounts,
  alerts,
  bankConnections,
  transactions,
  type Alert,
  type Ledger,
} from "../db/schema/index.ts";
import type { MoneyString } from "../lib/money.ts";
import { buildForecast, type Forecast } from "./forecast.ts";

/** The horizon behind «Risc {date}», the one Previsió opens with. */
export const OVERVIEW_DAYS = 90;

export interface PendingAlert {
  type: Alert["type"];
  title: string;
  /** How many alerts this line stands for. */
  count: number;
  /** The day it is about, or the earliest one of the group. */
  day: string | null;
  /** The balance an overdraft would reach. */
  amount: MoneyString | null;
}

export interface EspaiOverview {
  id: number;
  code: string;
  name: string;
  color: string;
  balance: MoneyString;
  toReview: number;
  /** Merchants behind `toReview`. A masked movement does not count one. */
  reviewMerchants: number;
  /** First day the forecast goes under the threshold. */
  riskDay: string | null;
  forecast: Forecast;
  alerts: PendingAlert[];
}

type AlertRow = Pick<Alert, "type" | "title" | "payload">;

const text = (value: unknown) => (typeof value === "string" ? value : null);

/** One line per kind of alert, so five missing bills do not take five lines. */
export function groupAlerts(rows: AlertRow[]): PendingAlert[] {
  return [...Map.groupBy(rows, (row) => row.type)].map(([type, group]) => {
    const days = group
      .map(({ payload }) => text(payload.breach_day) ?? text(payload.expected_date))
      .filter((day) => day !== null)
      .toSorted();
    return {
      type,
      title: group[0]?.title ?? "",
      count: group.length,
      day: days[0] ?? null,
      amount: text(group[0]?.payload.breach_amount),
    };
  });
}

export async function espaiOverviews(
  workspaces: Ledger[],
  options: { withAlerts: boolean },
): Promise<EspaiOverview[]> {
  const ids = workspaces.map((workspace) => workspace.id);
  if (ids.length === 0) return [];

  const [forecasts, reviews, alertRows] = await Promise.all([
    Promise.all(workspaces.map((workspace) => buildForecast(workspace, OVERVIEW_DAYS))),
    db
      .select({
        ledgerId: transactions.ledgerId,
        movements: count(),
        merchants: sql<number>`(count(distinct ${transactions.merchantId})
          filter (where coalesce(${transactions.displayDescription}, '') = ''))::int`,
      })
      .from(transactions)
      .where(and(inArray(transactions.ledgerId, ids), eq(transactions.needsReview, true)))
      .groupBy(transactions.ledgerId),
    options.withAlerts
      ? db
          .select()
          .from(alerts)
          .where(and(inArray(alerts.ledgerId, ids), inArray(alerts.status, ["new", "read"])))
          .orderBy(asc(alerts.id))
      : [],
  ]);

  return workspaces.flatMap((workspace, index) => {
    const forecast = forecasts[index];
    if (!forecast) return [];
    const review = reviews.find((row) => row.ledgerId === workspace.id);
    return {
      id: workspace.id,
      code: workspace.code,
      name: workspace.name,
      color: workspace.color,
      balance: forecast.openingBalance,
      toReview: review?.movements ?? 0,
      reviewMerchants: review?.merchants ?? 0,
      riskDay: forecast.firstOverdraft,
      forecast,
      alerts: groupAlerts(alertRows.filter((row) => row.ledgerId === workspace.id)),
    };
  });
}

/** When a bank of this espai was last read. Null when none ever was. */
export async function lastSync(ledgerId: number): Promise<Date | null> {
  const [row] = await db
    .select({ at: max(bankConnections.lastSyncAt) })
    .from(bankConnections)
    .innerJoin(accounts, eq(accounts.connectionId, bankConnections.id))
    .where(
      and(
        eq(accounts.ledgerId, ledgerId),
        eq(accounts.isActive, true),
        isNotNull(bankConnections.lastSyncAt),
      ),
    );
  return row?.at ?? null;
}
