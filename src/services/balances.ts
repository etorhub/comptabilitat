/**
 * Balances.
 *
 * The bank only gives today's balance. The historical curve, therefore, is
 * not queried: it is **rebuilt backwards** by subtracting each day's
 * transactions from the known balance.
 *
 * A translation of `backend/app/services/balances.py`.
 */

import { and, asc, eq, gt, gte, inArray, lt, lte, max, min, sql, sum } from "drizzle-orm";

import { db } from "../db/client.ts";
import { accounts, balances, transactions } from "../db/schema/index.ts";
import { Decimal, money, toMoneyString, type MoneyString } from "../lib/money.ts";
import { summariseSwitcher, type SwitcherFacts } from "../lib/switcher.ts";
import { addDays, addMonths } from "../lib/time.ts";

/** Order of preference: closing booked, available, and then any. */
const BALANCE_TYPE_PRIORITY = ["CLBD", "CLAV", "ITAV", "XPCD", "OTHR"];

export interface BalanceKnown {
  amount: MoneyString;
  currency: string;
  referenceDate: string;
  balanceType: string;
}

/** An account's last known balance, preferring the booked balance. */
export async function lastBalance(accountId: number): Promise<BalanceKnown | null> {
  const [last] = await db
    .select({ date: max(balances.referenceDate) })
    .from(balances)
    .where(eq(balances.accountId, accountId));

  if (!last?.date) return null;

  const candidates = await db
    .select({
      amount: balances.amount,
      currency: balances.currency,
      referenceDate: balances.referenceDate,
      balanceType: balances.balanceType,
    })
    .from(balances)
    .where(and(eq(balances.accountId, accountId), eq(balances.referenceDate, last.date)));

  if (candidates.length === 0) return null;

  const position = (type: string) => {
    const i = BALANCE_TYPE_PRIORITY.indexOf(type);
    return i === -1 ? BALANCE_TYPE_PRIORITY.length : i;
  };
  candidates.sort((a, b) => position(a.balanceType) - position(b.balanceType));

  return candidates[0] ?? null;
}

export interface WorkspaceBalance {
  total: MoneyString;
  /** The date of the most recent balance used. */
  date: string | null;
}

/** Sum of the last known balances of a workspace's active accounts. */
export async function workspaceBalance(ledgerId: number): Promise<WorkspaceBalance> {
  const accountList = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.ledgerId, ledgerId), eq(accounts.isActive, true)));

  let total = new Decimal(0);
  let date: string | null = null;

  for (const account of accountList) {
    const balance = await lastBalance(account.id);
    if (balance === null) continue;
    total = total.plus(money(balance.amount));
    if (date === null || balance.referenceDate > date) date = balance.referenceDate;
  }

  return { total: toMoneyString(total), date };
}

/**
 * Dot, name and balance for each espai in the sidebar switcher.
 *
 * One query for the accounts, then each account's last balance. A family
 * installation has a handful of espais, so the extra reads stay small.
 */
export async function switcherFacts(ledgerIds: number[]): Promise<Map<number, SwitcherFacts>> {
  const result = new Map<number, SwitcherFacts>();
  for (const id of ledgerIds) result.set(id, summariseSwitcher([]));
  if (ledgerIds.length === 0) return result;

  const rows = await db
    .select({
      id: accounts.id,
      ledgerId: accounts.ledgerId,
      name: accounts.name,
      product: accounts.product,
    })
    .from(accounts)
    .where(and(inArray(accounts.ledgerId, ledgerIds), eq(accounts.isActive, true)))
    .orderBy(asc(accounts.name));

  const grouped = new Map<number, { name: string; amount: MoneyString | null }[]>();
  for (const row of rows) {
    if (row.ledgerId === null) continue;
    const known = await lastBalance(row.id);
    const list = grouped.get(row.ledgerId) ?? [];
    list.push({
      name: row.name.trim() || row.product.trim(),
      amount: known?.amount ?? null,
    });
    grouped.set(row.ledgerId, list);
  }

  for (const [ledgerId, list] of grouped) {
    result.set(ledgerId, summariseSwitcher(list));
  }
  return result;
}

/**
 * What the balance would have been before the first imported movement:
 * today's bank balance minus every movement booked on or before that
 * balance's date.
 *
 * The chart does not start from this figure. It stays anchored on the bank
 * balance and walks backward; this only shows whether the imported history
 * reconciles.
 */
export async function impliedOpening(ledgerId: number): Promise<MoneyString | null> {
  const current = await workspaceBalance(ledgerId);
  if (current.date === null) return null;

  const [row] = await db
    .select({ total: sum(transactions.amount) })
    .from(transactions)
    .where(
      and(eq(transactions.ledgerId, ledgerId), lte(transactions.bookingDate, current.date)),
    );

  return toMoneyString(money(current.total).minus(money(row?.total ?? "0")));
}

export interface BalancePoint {
  day: string;
  balance: MoneyString;
}

/**
 * Sum of each account's preferred balance type on a given day (CLBD, then
 * CLAV, …). Days with no stored snapshot are absent from the map.
 */
async function knownBalancesByDay(
  ledgerIds: number[],
  dateFrom: string,
  dateTo: string,
): Promise<Map<string, Decimal>> {
  const accountList = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(inArray(accounts.ledgerId, ledgerIds), eq(accounts.isActive, true)));
  if (accountList.length === 0) return new Map();

  const accountIds = accountList.map((a) => a.id);
  const rows = await db
    .select({
      accountId: balances.accountId,
      day: balances.referenceDate,
      balanceType: balances.balanceType,
      amount: balances.amount,
    })
    .from(balances)
    .where(
      and(
        inArray(balances.accountId, accountIds),
        gte(balances.referenceDate, dateFrom),
        lte(balances.referenceDate, dateTo),
      ),
    );

  const position = (type: string) => {
    const i = BALANCE_TYPE_PRIORITY.indexOf(type);
    return i === -1 ? BALANCE_TYPE_PRIORITY.length : i;
  };

  // Per account and day, keep the preferred type.
  const best = new Map<string, { rank: number; amount: Decimal }>();
  for (const row of rows) {
    const key = `${row.accountId}|${row.day}`;
    const rank = position(row.balanceType);
    const current = best.get(key);
    if (current === undefined || rank < current.rank) {
      best.set(key, { rank, amount: money(row.amount) });
    }
  }

  const byDay = new Map<string, Decimal>();
  for (const [key, { amount }] of best) {
    const day = key.slice(key.indexOf("|") + 1);
    byDay.set(day, (byDay.get(day) ?? new Decimal(0)).plus(amount));
  }
  return byDay;
}

/**
 * Daily evolution of the balance, rebuilt backwards from today's balance.
 *
 * When the bank has left a snapshot for a day, that figure wins: a duplicate
 * transaction must not drag the whole curve into the red. Between snapshots
 * the day's net movement is still subtracted as before.
 */
export async function balanceSeries(
  ledgerIds: number[],
  dateFrom: string,
  dateTo: string,
): Promise<BalancePoint[]> {
  if (ledgerIds.length === 0) return [];

  let actual = new Decimal(0);
  for (const ledgerId of ledgerIds) {
    actual = actual.plus(money((await workspaceBalance(ledgerId)).total));
  }

  const [rows, known] = await Promise.all([
    db
      .select({ day: transactions.bookingDate, total: sum(transactions.amount) })
      .from(transactions)
      .where(
        and(
          inArray(transactions.ledgerId, ledgerIds),
          gt(transactions.bookingDate, dateFrom),
          lte(transactions.bookingDate, dateTo),
        ),
      )
      .groupBy(transactions.bookingDate)
      .orderBy(asc(transactions.bookingDate)),
    knownBalancesByDay(ledgerIds, dateFrom, dateTo),
  ]);

  const byDay = new Map(rows.map((f) => [f.day, money(f.total ?? "0")]));

  const series: BalancePoint[] = [];
  let cursor = dateTo;
  let running = actual;
  while (cursor >= dateFrom) {
    const snap = known.get(cursor);
    if (snap !== undefined) running = snap;
    series.push({ day: cursor, balance: toMoneyString(running) });
    running = running.minus(byDay.get(cursor) ?? new Decimal(0));
    cursor = addDays(cursor, -1);
  }
  series.reverse();
  return series;
}

/** How many closed months the monthly average looks back over. */
export const AVERAGE_MONTHS = 12;

export interface MonthlyBalanceChanges {
  /** The last closed month: how much the balance went up or down in it. */
  lastMonth: { period: string; change: MoneyString } | null;
  /** The average monthly change over the last closed months that are fully covered. */
  average: { change: MoneyString; months: number } | null;
}

/**
 * How much the balance moves in a month: the last closed one, and the average
 * over the last `AVERAGE_MONTHS` closed ones.
 *
 * A month's change is the sum of **all** its transactions, the same ones
 * `balanceSeries()` subtracts, so the figure matches the curve. A month only
 * counts when the history covers it whole: the first month imported usually
 * starts halfway and would drag the average. A covered month with no
 * transactions counts, as zero.
 */
export async function monthlyBalanceChanges(
  ledgerIds: number[],
  today: string,
): Promise<MonthlyBalanceChanges> {
  const none = { lastMonth: null, average: null };
  if (ledgerIds.length === 0) return none;

  const currentMonth = today.slice(0, 7);
  const lastMonth = addMonths(currentMonth, -1);
  const oldestMonth = addMonths(currentMonth, -AVERAGE_MONTHS);

  const [first] = await db
    .select({ day: min(transactions.bookingDate) })
    .from(transactions)
    .where(inArray(transactions.ledgerId, ledgerIds));
  if (!first?.day) return none;

  const period = sql<string>`substring(${transactions.bookingDate}::text, 1, 7)`;
  const rows = await db
    .select({ period, total: sum(transactions.amount) })
    .from(transactions)
    .where(
      and(
        inArray(transactions.ledgerId, ledgerIds),
        gte(transactions.bookingDate, `${oldestMonth}-01`),
        lt(transactions.bookingDate, `${currentMonth}-01`),
      ),
    )
    .groupBy(period);
  const byMonth = new Map(rows.map((r) => [r.period, money(r.total ?? "0")]));

  const changes: Decimal[] = [];
  let lastChange: Decimal | null = null;
  for (let month = oldestMonth; month <= lastMonth; month = addMonths(month, 1)) {
    if (`${month}-01` < first.day) continue;
    const change = byMonth.get(month) ?? new Decimal(0);
    changes.push(change);
    if (month === lastMonth) lastChange = change;
  }

  if (changes.length === 0) return none;
  const total = changes.reduce((acc, c) => acc.plus(c), new Decimal(0));
  return {
    lastMonth:
      lastChange === null ? null : { period: lastMonth, change: toMoneyString(lastChange) },
    average: { change: toMoneyString(total.dividedBy(changes.length)), months: changes.length },
  };
}
