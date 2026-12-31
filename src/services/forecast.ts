/**
 * Projection of the balance.
 *
 * Confirmed schedules are added to today's balance. On top of that, the
 * expected line subtracts the average daily non-recurring spending of the
 * last twelve complete months. The range goes from the schedules alone to a
 * high daily rate. The real line stays anchored on the bank balance.
 */

import { and, eq, min } from "drizzle-orm";

import { db } from "../db/client.ts";
import { categories, recurringSeries, transactions, type Ledger } from "../db/schema/index.ts";
import { config } from "../lib/config.ts";
import { Decimal, money, toMoneyString, type MoneyString } from "../lib/money.ts";
import { addDays, daysBetween, todayLocal } from "../lib/time.ts";
import { createAlert, resolveAlert } from "./alerts.ts";
import { notifyAlerts } from "./notify.ts";
import {
  workspaceBalance,
  balanceSeries,
  impliedOpening,
  type BalancePoint,
} from "./balances.ts";
import { seriesOfClosedAccounts } from "./connections.ts";
import { variableSpendRate } from "./reports.ts";

/**
 * The top of the range, per day. A household that already spends more than
 * this gets its own average instead, or the range would not hold the estimate.
 */
export const HIGH_DAILY_SPEND = "25.00";

export interface EventExpected {
  day: string;
  label: string;
  amount: MoneyString;
  seriesId: number | null;
  categorySlug: string | null;
  categoryName: string | null;
  categoryColor: string | null;
}

export interface ForecastEvent extends EventExpected {
  /** Expected balance once this one has gone through. */
  balanceAfter: MoneyString;
}

export interface ForecastPoint {
  day: string;
  expected: MoneyString;
  /** The bottom of the range: the schedules and the high daily rate. */
  low: MoneyString;
  /** The top of the range: the schedules alone. */
  high: MoneyString;
}

export interface ForecastMark {
  day: string;
  amount: MoneyString;
  label?: string;
}

export interface Forecast {
  ledgerId: number;
  ledgerName: string;
  currency: string;
  openingBalance: MoneyString;
  /**
   * Today's balance minus movements booked up to that balance's date.
   * The drawn history does not start here.
   */
  impliedOpening: MoneyString | null;
  threshold: MoneyString;
  horizonDays: number;
  /** Average daily non-recurring spending. Positive. The expected line subtracts it. */
  dailySpend: MoneyString;
  /** The daily rate at the top of the range. */
  highDailySpend: MoneyString;
  /** Every confirmed receipt and income inside the horizon, with its sign. */
  confirmedTotal: MoneyString;
  /** Average daily spending over the whole horizon. Positive. */
  habitualSpend: MoneyString;
  /** Today's balance plus `confirmedTotal` minus `habitualSpend`. */
  finalBalance: MoneyString;
  range: { low: MoneyString; high: MoneyString };
  /** Real balance rebuilt backwards (same width as the horizon). */
  history: BalancePoint[];
  points: ForecastPoint[];
  events: ForecastEvent[];
  /** Lowest expected balance before the next recurring income. */
  lowPoint: ForecastMark | null;
  /** Next confirmed recurring income inside the horizon. */
  nextIncome: ForecastMark | null;
  firstOverdraft: string | null;
  firstOverdraftAmount: MoneyString | null;
}

/** Confirmed expected direct debits from here to the horizon. */
export async function eventsExpected(
  ledgerId: number,
  horitzo: string,
  start?: string,
): Promise<EventExpected[]> {
  const begin = start ?? todayLocal();
  const events: EventExpected[] = [];

  const activeSeries = await db
    .select({
      id: recurringSeries.id,
      label: recurringSeries.label,
      expectedAmount: recurringSeries.expectedAmount,
      intervalDays: recurringSeries.intervalDays,
      nextExpectedDate: recurringSeries.nextExpectedDate,
      lastSeenDate: recurringSeries.lastSeenDate,
      categorySlug: categories.slug,
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(recurringSeries)
    .leftJoin(categories, eq(categories.id, recurringSeries.categoryId))
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        eq(recurringSeries.status, "active"),
        eq(recurringSeries.includeInForecast, true),
      ),
    );

  const closed = await seriesOfClosedAccounts(ledgerId);

  for (const series of activeSeries) {
    if (closed.has(series.id)) continue;
    const interval = Math.max(series.intervalDays, 1);
    let occurrence = series.nextExpectedDate ?? addDays(series.lastSeenDate, interval);

    while (occurrence < begin) occurrence = addDays(occurrence, interval);

    while (occurrence <= horitzo) {
      events.push({
        day: occurrence,
        label: series.label,
        amount: series.expectedAmount,
        seriesId: series.id,
        categorySlug: series.categorySlug,
        categoryName: series.categoryName,
        categoryColor: series.categoryColor,
      });
      occurrence = addDays(occurrence, interval);
    }
  }

  events.sort((a, b) => a.day.localeCompare(b.day));
  return events;
}

/**
 * The real line: as far back as the horizon reaches forward, but never before
 * the history does. The day before the first movement is the opening balance;
 * anything earlier would be a flat line nobody measured.
 */
async function pastBalances(
  ledgerId: number,
  start: string,
  days: number,
): Promise<BalancePoint[]> {
  const [first] = await db
    .select({ day: min(transactions.bookingDate) })
    .from(transactions)
    .where(eq(transactions.ledgerId, ledgerId));
  let from = addDays(start, -days);
  if (first?.day && addDays(first.day, -1) > from) from = addDays(first.day, -1);
  return balanceSeries([ledgerId], from, start);
}

export async function buildForecast(
  workspace: Ledger,
  horizonDays?: number,
  today?: string,
): Promise<Forecast> {
  const days = horizonDays ?? config.forecastHorizonDays;
  const start = today ?? todayLocal();
  const horitzo = addDays(start, days);

  const [{ total: balance }, events, history, spend, opening] = await Promise.all([
    workspaceBalance(workspace.id),
    eventsExpected(workspace.id, horitzo, start),
    pastBalances(workspace.id, start, days),
    variableSpendRate([workspace.id], start),
    impliedOpening(workspace.id),
  ]);

  const byDay = new Map<string, EventExpected[]>();
  for (const e of events) byDay.set(e.day, [...(byDay.get(e.day) ?? []), e]);

  const threshold = money(workspace.overdraftThreshold);
  const daily = money(spend.daily);
  const highDaily = Decimal.max(money(HIGH_DAILY_SPEND), daily);

  const points: ForecastPoint[] = [];
  let expectedRunning = money(balance);
  let billsOnly = money(balance);
  let highSpend = money(balance);
  let firstOverdraft: string | null = null;
  let firstOverdraftAmount: MoneyString | null = null;
  const dated: ForecastEvent[] = [];

  for (let offset = 0; offset <= days; offset += 1) {
    const day = addDays(start, offset);
    const due = byDay.get(day) ?? [];
    // Today's balance already includes today. The daily rate applies from
    // tomorrow, so the line leaves today's balance and then slopes.
    const variable = offset === 0 ? new Decimal(0) : daily;
    expectedRunning = expectedRunning.minus(variable);
    highSpend = highSpend.minus(offset === 0 ? new Decimal(0) : highDaily);
    for (const event of due) {
      const amount = money(event.amount);
      expectedRunning = expectedRunning.plus(amount);
      billsOnly = billsOnly.plus(amount);
      highSpend = highSpend.plus(amount);
      dated.push({ ...event, balanceAfter: toMoneyString(expectedRunning) });
    }

    const expected = expectedRunning.toDecimalPlaces(2);
    points.push({
      day,
      expected: toMoneyString(expected),
      low: toMoneyString(highSpend.toDecimalPlaces(2)),
      high: toMoneyString(billsOnly.toDecimalPlaces(2)),
    });

    if (firstOverdraft === null && expected.lt(threshold)) {
      firstOverdraft = day;
      firstOverdraftAmount = toMoneyString(expected);
    }
  }

  // One due today is already behind the answer to «will I make it to payday».
  const nextIncomeEvent = events.find(
    (event) => event.day > start && money(event.amount).isPositive(),
  );
  let lowPoint: ForecastMark | null = null;
  for (const point of points) {
    if (nextIncomeEvent !== undefined && point.day >= nextIncomeEvent.day) break;
    if (lowPoint === null || money(point.expected).lt(money(lowPoint.amount))) {
      lowPoint = { day: point.day, amount: point.expected };
    }
  }

  return {
    ledgerId: workspace.id,
    ledgerName: workspace.name,
    currency: workspace.currency,
    openingBalance: balance,
    impliedOpening: opening,
    threshold: workspace.overdraftThreshold,
    horizonDays: days,
    dailySpend: spend.daily,
    highDailySpend: toMoneyString(highDaily),
    confirmedTotal: toMoneyString(
      events.reduce((total, event) => total.plus(money(event.amount)), new Decimal(0)),
    ),
    habitualSpend: toMoneyString(daily.times(days)),
    finalBalance: toMoneyString(expectedRunning),
    range: {
      low: toMoneyString(highSpend),
      high: toMoneyString(billsOnly),
    },
    history,
    points,
    events: dated,
    lowPoint,
    nextIncome:
      nextIncomeEvent === undefined
        ? null
        : {
            day: nextIncomeEvent.day,
            amount: nextIncomeEvent.amount,
            label: nextIncomeEvent.label,
          },
    firstOverdraft,
    firstOverdraftAmount,
  };
}

export async function checkOverdrafts(
  workspace: Ledger,
  horizonDays?: number,
  today?: string,
): Promise<number> {
  const start = today ?? todayLocal();
  const forecast = await buildForecast(workspace, horizonDays, start);
  if (forecast.firstOverdraft === null) {
    await resolveAlert(`overdraft:${workspace.id}`);
    return 0;
  }

  const viewDays = daysBetween(start, forecast.firstOverdraft);
  // The last bill up to that day is the one that takes the balance under.
  const cause = forecast.events.findLast(
    (e) => e.day <= (forecast.firstOverdraft as string) && money(e.amount).isNegative(),
  );

  let body =
    `Amb el saldo actual de ${money(forecast.openingBalance).toFixed(2)} EUR, els rebuts ` +
    `previstos confirmats i una despesa variable de ${money(forecast.dailySpend).toFixed(2)} EUR al dia, ` +
    `el saldo baixaria a ${money(forecast.firstOverdraftAmount).toFixed(2)} EUR el ` +
    `${forecast.firstOverdraft}.`;
  if (cause) body += ` El rebut que el fa baixar és ${cause.label}.`;

  const written = await createAlert({
    type: "projected_overdraft",
    ledgerId: workspace.id,
    dedupKey: `overdraft:${workspace.id}`,
    title: `${workspace.name}: possible descobert d'aquí a ${viewDays} dies`,
    body: body,
    severity: viewDays <= 14 ? "critical" : "warning",
    situation: {
      day: forecast.firstOverdraft,
      amount: forecast.firstOverdraftAmount,
    },
    payload: {
      ledger_id: workspace.id,
      breach_day: forecast.firstOverdraft,
      breach_amount: forecast.firstOverdraftAmount,
      starting_balance: forecast.openingBalance,
      cause: cause?.label ?? null,
    },
  });

  // A failed send leaves `notifiedAt` empty and the digest retries it.
  // A quieter update keeps the stamp, so it does not send again.
  if (written?.notify) {
    await notifyAlerts([written.row], {
      title: "Possible descobert",
      subtitle: "La previsió baixa del llindar d'aquest espai.",
    });
  }

  return written?.created ? 1 : 0;
}
