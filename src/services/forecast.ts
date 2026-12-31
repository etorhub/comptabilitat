/**
 * Projection of the balance.
 *
 * Confirmed schedules, and the bills Subministraments forecasts, are added to
 * today's balance. On top of that, the
 * expected line subtracts the average daily non-recurring spending of the
 * last twelve complete months. The range goes from the schedules alone to a
 * high daily rate. The real line stays anchored on the bank balance.
 */

import { and, eq, isNull, min, notInArray, or, type SQL } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  categories,
  recurringSeries,
  transactions,
  type Ledger,
  type LedgerKind,
} from "../db/schema/index.ts";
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
import { isContribution } from "./recurring.ts";
import { variableSpendRate } from "./reports.ts";
import { followedUtilities } from "./utilities.ts";
import { coming, shiftMonths } from "./utility-rules.ts";

/**
 * The top of the range, per day. A household that already spends more than
 * this gets its own average instead, or the range would not hold the estimate.
 */
export const HIGH_DAILY_SPEND = "25.00";

export interface EventExpected {
  day: string;
  label: string;
  amount: MoneyString;
  /** The category, when Subministraments forecasts it. */
  utilityId: number | null;
  /** It comes once or twice a year. */
  isYearly: boolean;
  /** It comes from another espai, or goes to one. */
  isContribution: boolean;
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
  /** What the espai is for: the next income is a salary or a contribution. */
  kind: LedgerKind;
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

const isExpense = (series: { expectedAmount: MoneyString }) =>
  money(series.expectedAmount).isNegative();

export interface ExpectedFlow {
  events: EventExpected[];
  /** Average daily spending of everything that is not in `events`. Positive. */
  daily: MoneyString;
}

/**
 * What will come in and go out up to a day: the confirmed series, the bills of
 * Subministraments, and the daily rate of the rest.
 *
 * The three come together so that nothing counts twice. A utility takes the
 * place of the series of its category, and its bills leave the daily rate.
 */
export async function expectedFlow(
  ledgerId: number,
  horitzo: string,
  start?: string,
  /** Narrows the daily rate. Estalvi leaves out what goes to an investment. */
  only?: SQL,
): Promise<ExpectedFlow> {
  const begin = start ?? todayLocal();
  const events: EventExpected[] = [];

  const [activeSeries, closed, utilities, plan] = await Promise.all([
    db
      .select({
        id: recurringSeries.id,
        label: recurringSeries.label,
        expectedAmount: recurringSeries.expectedAmount,
        intervalDays: recurringSeries.intervalDays,
        cadence: recurringSeries.cadence,
        signature: recurringSeries.signature,
        nextExpectedDate: recurringSeries.nextExpectedDate,
        lastSeenDate: recurringSeries.lastSeenDate,
        includeInForecast: recurringSeries.includeInForecast,
        categoryId: recurringSeries.categoryId,
        categorySlug: categories.slug,
        categoryName: categories.name,
        categoryColor: categories.color,
      })
      .from(recurringSeries)
      .leftJoin(categories, eq(categories.id, recurringSeries.categoryId))
      .where(and(eq(recurringSeries.ledgerId, ledgerId), eq(recurringSeries.status, "active"))),
    seriesOfClosedAccounts(ledgerId),
    followedUtilities(ledgerId, begin),
    db
      .select({ id: categories.id, color: categories.color })
      .from(categories)
      .where(eq(categories.ledgerId, ledgerId)),
  ]);
  const isLive = (series: (typeof activeSeries)[number]) =>
    series.includeInForecast && !closed.has(series.id);

  const byUtilities = new Set<number>();
  for (const { categoryId, slug, name, bills, every } of utilities) {
    // Somebody paused its series, or its account is closed: it stays out.
    const own = activeSeries.filter((s) => s.categoryId === categoryId && isExpense(s));
    if (own.length > 0 && !own.some(isLive)) continue;
    // A year ahead at least, to tell a yearly bill from one that will not come.
    const year = shiftMonths(begin, 12);
    const next = coming(bills, begin, horitzo > year ? horitzo : year);
    if (next.length === 0) continue;

    byUtilities.add(categoryId);
    for (const bill of next.filter(({ day }) => day <= horitzo)) {
      events.push({
        day: bill.day,
        label: name,
        amount: toMoneyString(money(bill.amount).negated()),
        utilityId: categoryId,
        isYearly: every >= 6,
        isContribution: false,
        categorySlug: slug,
        categoryName: name,
        categoryColor: plan.find(({ id }) => id === categoryId)?.color ?? null,
      });
    }
  }

  for (const series of activeSeries) {
    if (!isLive(series) || (byUtilities.has(series.categoryId) && isExpense(series))) continue;
    const interval = Math.max(series.intervalDays, 1);
    let occurrence = series.nextExpectedDate ?? addDays(series.lastSeenDate, interval);

    while (occurrence < begin) occurrence = addDays(occurrence, interval);

    while (occurrence <= horitzo) {
      events.push({
        day: occurrence,
        label: series.label,
        amount: series.expectedAmount,
        utilityId: null,
        isYearly: series.cadence === "annual" || series.cadence === "semiannual",
        isContribution: isContribution(series),
        categorySlug: series.categorySlug,
        categoryName: series.categoryName,
        categoryColor: series.categoryColor,
      });
      occurrence = addDays(occurrence, interval);
    }
  }

  events.sort((a, b) => a.day.localeCompare(b.day));
  const ids = [...byUtilities];
  const rest =
    ids.length === 0
      ? undefined
      : or(isNull(transactions.categoryId), notInArray(transactions.categoryId, ids));
  const { daily } = await variableSpendRate([ledgerId], begin, and(only, rest));
  return { events, daily };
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

  const [{ total: balance }, { events, daily: rate }, history, opening] = await Promise.all([
    workspaceBalance(workspace.id),
    expectedFlow(workspace.id, horitzo, start),
    pastBalances(workspace.id, start, days),
    impliedOpening(workspace.id),
  ]);

  const byDay = new Map<string, EventExpected[]>();
  for (const e of events) byDay.set(e.day, [...(byDay.get(e.day) ?? []), e]);

  const threshold = money(workspace.overdraftThreshold);
  const daily = money(rate);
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
    kind: workspace.kind,
    ledgerName: workspace.name,
    currency: workspace.currency,
    openingBalance: balance,
    impliedOpening: opening,
    threshold: workspace.overdraftThreshold,
    horizonDays: days,
    dailySpend: rate,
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
