/**
 * Aggregates for the dashboards and the reports.
 *
 * The invariant of this whole file: **transfers between the owner's own
 * accounts and excluded transactions never count** as income or as expense,
 * they only move money around. And only booked transactions (`booked`) are
 * counted, not the pending ones.
 *
 * A translation of `backend/app/services/reports.py`. The Python used
 * PostgreSQL's `to_char` to group by month; here it is done with `substring`,
 * which does the same over a `date` column and ties us less to the engine.
 */

import {
  and,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
  sum,
  type SQL,
} from "drizzle-orm";

import { db } from "../db/client.ts";
import { categories, merchants, transactions } from "../db/schema/index.ts";
import { balance, money } from "../lib/format.ts";
import {
  Decimal,
  money as decimal,
  toMoneyString,
  ZERO,
  type MoneyString,
} from "../lib/money.ts";
import { addDays, addMonths, daysBetween, todayLocal } from "../lib/time.ts";
import { countableTransactions } from "./filters.ts";
import { effectiveReportingDate } from "./reporting-date.ts";
import { transactionViewsWhere, type TransactionView } from "./transactions.ts";

/** See `services/filters.ts`: the definition lives in one place. */
function baseFilter(
  ledgerIds: number[],
  dateFrom: string | null,
  dateTo: string | null,
): SQL | undefined {
  return countableTransactions({ workspaces: ledgerIds, des: dateFrom, to: dateTo });
}

/** First day of the month and first day of the next month. */
export function monthBounds(reference?: string): [string, string] {
  const base = reference ?? todayLocal();
  const any = Number(base.slice(0, 4));
  const month = Number(base.slice(5, 7));
  const first = `${base.slice(0, 7)}-01`;
  const next =
    month === 12 ? `${any + 1}-01-01` : `${any}-${String(month + 1).padStart(2, "0")}-01`;
  return [first, next];
}

export interface IncomeAndExpenses {
  income: MoneyString;
  /** Positive, even though in the database they are negative. */
  expenses: MoneyString;
  cleaned: MoneyString;
}

export async function incomeAndExpenses(
  ledgerIds: number[],
  dateFrom: string | null,
  dateTo: string | null,
): Promise<IncomeAndExpenses> {
  if (ledgerIds.length === 0) {
    return { income: "0.00", expenses: "0.00", cleaned: "0.00" };
  }

  const [row] = await db
    .select({
      income: sql<string>`coalesce(sum(case when ${transactions.amount} > 0 then ${transactions.amount} else 0 end), 0)`,
      expenses: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 then -${transactions.amount} else 0 end), 0)`,
    })
    .from(transactions)
    .where(baseFilter(ledgerIds, dateFrom, dateTo));

  const income = decimal(row?.income ?? "0");
  const expenses = decimal(row?.expenses ?? "0");

  return {
    income: toMoneyString(income),
    expenses: toMoneyString(expenses),
    cleaned: toMoneyString(income.minus(expenses)),
  };
}

export interface MonthlyPoint {
  periode: string;
  income: MoneyString;
  /** Total expenses (= fixed + variable). */
  expenses: MoneyString;
  /** Expenses linked to an occurrence of a recurring series. */
  fixedExpenses: MoneyString;
  /** Expenses that are not from a recurring series. */
  variableExpenses: MoneyString;
  cleaned: MoneyString;
  /** The month is not over. Totals skip it, and the result line does not plot it. */
  inProgress?: boolean;
}

/** The transaction has at least one occurrence in `recurring_occurrences`. */
const isFixedExpense = sql`exists (
  select 1 from recurring_occurrences
  where recurring_occurrences.transaction_id = ${transactions.id}
)`;

/** Income, expenses (fixed / variable) and result for each month. */
export async function monthlySeries(
  ledgerIds: number[],
  dateFrom: string,
  dateTo: string,
): Promise<MonthlyPoint[]> {
  if (ledgerIds.length === 0) return [];

  const periode = sql<string>`substring(${effectiveReportingDate}::text, 1, 7)`;

  const rows = await db
    .select({
      periode,
      income: sql<string>`coalesce(sum(case when ${transactions.amount} > 0 then ${transactions.amount} else 0 end), 0)`,
      expenses: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 then -${transactions.amount} else 0 end), 0)`,
      fixedExpenses: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 and ${isFixedExpense} then -${transactions.amount} else 0 end), 0)`,
      variableExpenses: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 and not ${isFixedExpense} then -${transactions.amount} else 0 end), 0)`,
    })
    .from(transactions)
    .where(baseFilter(ledgerIds, dateFrom, dateTo))
    .groupBy(periode)
    .orderBy(periode);

  return rows.map((f) => {
    const income = decimal(f.income);
    const expenses = decimal(f.expenses);
    return {
      periode: f.periode,
      income: toMoneyString(income),
      expenses: toMoneyString(expenses),
      fixedExpenses: toMoneyString(decimal(f.fixedExpenses)),
      variableExpenses: toMoneyString(decimal(f.variableExpenses)),
      cleaned: toMoneyString(income.minus(expenses)),
    };
  });
}

export interface PeriodFigures {
  months: number;
  income: MoneyString;
  expenses: MoneyString;
  fixedExpenses: MoneyString;
  variableExpenses: MoneyString;
  /** Income minus expenses over the whole period. */
  saving: MoneyString;
  savingPerMonth: MoneyString;
  /** Whole percent of income kept, or null when there was no income. */
  savingRate: number | null;
}

const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));

/** Calendar months a range touches. An empty range (end before start) has none. */
export function monthsInRange(from: string, to: string): number {
  if (to < from) return 0;
  return monthIndex(to) - monthIndex(from) + 1;
}

/**
 * The four figures of Informes. An open month is in `points` for the chart
 * and is skipped here: only finished months are summed.
 */
export function periodFigures(points: MonthlyPoint[], from: string, to: string): PeriodFigures {
  const closed = points.filter((point) => !point.inProgress);
  const total = (pick: (point: MonthlyPoint) => string) =>
    closed.reduce((acc, point) => acc.plus(decimal(pick(point))), ZERO);

  const income = total((point) => point.income);
  const expenses = total((point) => point.expenses);
  const fixed = total((point) => point.fixedExpenses);
  const saving = income.minus(expenses);
  const months = monthsInRange(from, to);

  return {
    months,
    income: toMoneyString(income),
    expenses: toMoneyString(expenses),
    fixedExpenses: toMoneyString(fixed),
    variableExpenses: toMoneyString(expenses.minus(fixed)),
    saving: toMoneyString(saving),
    savingPerMonth: toMoneyString(months === 0 ? ZERO : saving.dividedBy(months)),
    savingRate: income.isZero()
      ? null
      : Math.round(saving.dividedBy(income).times(100).toNumber()),
  };
}

export interface VariableSpendRate {
  /** Mean daily variable expense over the last 12 complete months. Positive. */
  daily: MoneyString;
}

const NO_VARIABLE_SPEND: VariableSpendRate = { daily: "0.00" };

function daysInMonth(month: string): number {
  return daysBetween(`${month}-01`, `${addMonths(month, 1)}-01`);
}

/**
 * How fast non-recurring spending runs.
 *
 * Booked, not excluded, not a transfer between accounts this installation
 * holds, and not already a recurring occurrence. Income does not reduce it.
 * The window is the last twelve complete months: the open month is left out,
 * and a month with nothing counts as zero.
 */
export async function variableSpendRate(
  ledgerIds: number[],
  today: string,
): Promise<VariableSpendRate> {
  if (ledgerIds.length === 0) return NO_VARIABLE_SPEND;

  const currentMonth = today.slice(0, 7);
  const startMonth = addMonths(currentMonth, -12);
  const endMonth = addMonths(currentMonth, -1);
  const dateFrom = `${startMonth}-01`;
  const dateTo = addDays(`${addMonths(endMonth, 1)}-01`, -1);

  const periode = sql<string>`substring(${effectiveReportingDate}::text, 1, 7)`;
  const rows = await db
    .select({
      periode,
      total: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 and not ${isFixedExpense} then -${transactions.amount} else 0 end), 0)`,
    })
    .from(transactions)
    .where(baseFilter(ledgerIds, dateFrom, dateTo))
    .groupBy(periode);

  const byMonth = new Map(rows.map((row) => [row.periode, decimal(row.total)]));
  const monthly: Decimal[] = [];
  let days = 0;
  for (let month = startMonth; month <= endMonth; month = addMonths(month, 1)) {
    monthly.push(byMonth.get(month) ?? ZERO);
    days += daysInMonth(month);
  }
  if (days === 0 || monthly.length === 0) return NO_VARIABLE_SPEND;

  const total = monthly.reduce((acc, value) => acc.plus(value), ZERO);

  return { daily: toMoneyString(total.dividedBy(days)) };
}

export interface CategoryPart {
  categoryId: number | null;
  categoryName: string;
  color: string | null;
  amount: MoneyString;
  /** Share of the total, from 0 to 1. */
  share: number;
  transactions: number;
}

/**
 * Breakdown by category, **grouping by the parent category**.
 *
 * The transactions of a subcategory count under their parent; those that have
 * no parent or are not classified stay as they are.
 */
export async function categoryBreakdown(
  ledgerIds: number[],
  dateFrom: string | null,
  dateTo: string | null,
  expenses = true,
  limit = 30,
): Promise<CategoryPart[]> {
  if (ledgerIds.length === 0) return [];

  const parent = sql`pare`;
  const groupId = sql<number | null>`coalesce(pare.id, ${categories.id})`;
  const groupName = sql<string | null>`coalesce(pare.name, ${categories.name})`;
  const groupColor = sql<string | null>`coalesce(pare.color, ${categories.color})`;
  const total = sql<string>`sum(abs(${transactions.amount}))`;

  const rows = await db
    .select({
      groupId: groupId,
      groupName: groupName,
      color: groupColor,
      amount: total,
      transactionCount: count(transactions.id),
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(sql`categories as ${parent}`, sql`pare.id = ${categories.parentId}`)
    .where(
      and(
        baseFilter(ledgerIds, dateFrom, dateTo),
        expenses ? sql`${transactions.amount} < 0` : sql`${transactions.amount} > 0`,
      ),
    )
    .groupBy(groupId, groupName, groupColor)
    .orderBy(sql`sum(abs(${transactions.amount})) desc`)
    .limit(limit);

  const grandTotal = rows.reduce((acc, f) => acc.plus(decimal(f.amount)), new Decimal(0));

  return rows.map((f) => ({
    categoryId: f.groupId,
    categoryName: f.groupName ?? "Sense classificar",
    color: f.color,
    amount: toMoneyString(decimal(f.amount)),
    share: grandTotal.isZero() ? 0 : decimal(f.amount).dividedBy(grandTotal).toNumber(),
    transactions: f.transactionCount,
  }));
}

export interface MerchantPart {
  merchantId: number | null;
  merchantName: string;
  amount: MoneyString;
  transactions: number;
}

/**
 * The merchants where the most was spent.
 *
 * **Masked transactions do not appear here**: the merchant's name is
 * precisely what was meant to be hidden, and a ranking like this would show
 * it again.
 */
export async function merchantBreakdown(
  ledgerIds: number[],
  dateFrom: string | null,
  dateTo: string | null,
  limit = 20,
): Promise<MerchantPart[]> {
  if (ledgerIds.length === 0) return [];

  const total = sql<string>`sum(abs(${transactions.amount}))`;

  const rows = await db
    .select({
      merchantId: transactions.merchantId,
      merchantName: merchants.displayName,
      amount: total,
      transactionCount: count(transactions.id),
    })
    .from(transactions)
    .innerJoin(merchants, eq(merchants.id, transactions.merchantId))
    .where(
      and(
        baseFilter(ledgerIds, dateFrom, dateTo),
        sql`${transactions.amount} < 0`,
        isNull(transactions.displayDescription),
      ),
    )
    .groupBy(transactions.merchantId, merchants.displayName)
    .orderBy(sql`sum(abs(${transactions.amount})) desc`)
    .limit(limit);

  return rows.map((f) => ({
    merchantId: f.merchantId,
    merchantName: f.merchantName ?? "—",
    amount: toMoneyString(decimal(f.amount)),
    transactions: f.transactionCount,
  }));
}

export interface TransferSummary {
  /**
   * Cross-workspace transfers only, signed. Positive means money arrived
   * from another workspace. A pair inside one workspace stays at zero: it is
   * not a line of its own.
   */
  traspassos: MoneyString;
  /** Income removed from the totals because it was a transfer. */
  incomeLeftOut: MoneyString;
  /** Expenses removed from the totals because they were a transfer. Positive. */
  expensesLeftOut: MoneyString;
}

const EMPTY_TRANSFERS: TransferSummary = {
  traspassos: "0.00",
  incomeLeftOut: "0.00",
  expensesLeftOut: "0.00",
};

/** The paired rows `countableTransactions` drops for being a transfer, and only those. */
function pairedTransfers(
  ledgerIds: number[],
  dateFrom: string | null,
  dateTo: string | null,
): SQL | undefined {
  return and(
    inArray(transactions.ledgerId, ledgerIds),
    eq(transactions.status, "booked"),
    eq(transactions.isExcluded, false),
    isNotNull(transactions.transferGroupId),
    dateFrom == null ? undefined : gte(effectiveReportingDate, dateFrom),
    dateTo == null ? undefined : lte(effectiveReportingDate, dateTo),
  );
}

/**
 * How much paired transfers took out of this report, and the cross-workspace
 * part of that, which the downloads name on its own.
 *
 * Same-workspace and cross-workspace pairs both carry `transfer_group_id`,
 * so `countableTransactions` has already dropped them from income, expenses
 * and the breakdowns. This reads those rows back.
 */
export async function transferSummary(
  ledgerIds: number[],
  dateFrom: string | null,
  dateTo: string | null,
): Promise<TransferSummary> {
  if (ledgerIds.length === 0) return EMPTY_TRANSFERS;

  const otherWorkspace = sql`exists (
    select 1 from transactions as altre
    where altre.transfer_group_id = ${transactions.transferGroupId}
      and altre.ledger_id <> ${transactions.ledgerId}
  )`;

  const [row] = await db
    .select({
      income: sql<string>`coalesce(sum(case when ${transactions.amount} > 0 then ${transactions.amount} else 0 end), 0)`,
      expenses: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 then -${transactions.amount} else 0 end), 0)`,
      traspassos: sql<string>`coalesce(sum(case when ${otherWorkspace} then ${transactions.amount} else 0 end), 0)`,
    })
    .from(transactions)
    .where(pairedTransfers(ledgerIds, dateFrom, dateTo));

  return {
    traspassos: toMoneyString(decimal(row?.traspassos ?? "0")),
    incomeLeftOut: toMoneyString(decimal(row?.income ?? "0")),
    expensesLeftOut: toMoneyString(decimal(row?.expenses ?? "0")),
  };
}

export interface LeftOutTransfer {
  /** The debit when this report holds it, otherwise the credit. */
  movement: TransactionView;
  /** Without its sign: what moved, whichever way it went. */
  amount: MoneyString;
  /** The account it reached, when that leg is in this report too. */
  toAccount: string | null;
}

export interface LeftOutTransfers {
  /** The sum of `transfers`. */
  amount: MoneyString;
  transfers: LeftOutTransfer[];
}

/**
 * The transfers this report leaves out, one entry each.
 *
 * A pair inside one workspace has both legs here. Listing the two would count
 * the money twice, or cancel it to zero, so the debit stands for the pair.
 */
export async function leftOutTransfers(
  ledgerIds: number[],
  dateFrom: string,
  dateTo: string,
): Promise<LeftOutTransfers> {
  if (ledgerIds.length === 0) return { amount: "0.00", transfers: [] };

  // No cut: the note's amount is the sum of this list, so it has to be whole.
  const legs = await transactionViewsWhere(
    pairedTransfers(ledgerIds, dateFrom, dateTo),
    "date",
    Number.MAX_SAFE_INTEGER,
  );

  const transfers = [...Map.groupBy(legs, (leg) => leg.transferGroupId).values()].flatMap(
    (pair) => {
      const debit = pair.find((leg) => decimal(leg.amount).isNegative());
      const credit = pair.find((leg) => decimal(leg.amount).isPositive());
      const movement = debit ?? credit;
      if (movement === undefined) return [];
      return [
        {
          movement,
          amount: toMoneyString(decimal(movement.amount).abs()),
          toAccount: debit && credit ? credit.accountName : null,
        },
      ];
    },
  );

  return {
    amount: toMoneyString(transfers.reduce((acc, t) => acc.plus(decimal(t.amount)), ZERO)),
    transfers,
  };
}

/** The sentence the PDF and the spreadsheet use. Null when nothing was left out. */
export function describeTransfers(summary: TransferSummary): string | null {
  if (decimal(summary.incomeLeftOut).isZero() && decimal(summary.expensesLeftOut).isZero()) {
    return null;
  }

  let text =
    `S'han deixat fora ${balance(summary.expensesLeftOut)} de despeses ` +
    `i ${balance(summary.incomeLeftOut)} d'ingressos, perquè són traspassos entre comptes d'aquesta instal·lació.`;
  if (!decimal(summary.traspassos).isZero()) {
    text += ` Entre espais: ${money(summary.traspassos)}.`;
  }
  return text;
}

export async function countPendingReview(ledgerIds: number[]): Promise<number> {
  if (ledgerIds.length === 0) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(transactions)
    .where(and(inArray(transactions.ledgerId, ledgerIds), eq(transactions.needsReview, true)));
  return row?.n ?? 0;
}

export async function countUnclassified(ledgerIds: number[]): Promise<number> {
  if (ledgerIds.length === 0) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(transactions)
    .where(
      and(
        inArray(transactions.ledgerId, ledgerIds),
        isNull(transactions.categoryId),
        isNull(transactions.transferGroupId),
        eq(transactions.isExcluded, false),
      ),
    );
  return row?.n ?? 0;
}

export { sum };
