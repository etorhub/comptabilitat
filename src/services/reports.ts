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
import {
  countableTransactions,
  countedAmount,
  coveredPart,
  otherWorkspace,
} from "./filters.ts";
import { merchantLabel } from "./merchant-label.ts";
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
      income: sql<string>`coalesce(sum(case when ${countedAmount} > 0 then ${countedAmount} else 0 end), 0)`,
      expenses: sql<string>`coalesce(sum(case when ${countedAmount} < 0 then -${countedAmount} else 0 end), 0)`,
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
  /** Paid by what somebody linked to it, so it is in none of the figures above. */
  covered?: MoneyString;
  /** The month is not over. Totals skip it, and the result line does not plot it. */
  inProgress?: boolean;
}

/** The transaction has at least one occurrence in `recurring_occurrences`. */
export const isFixedExpense = sql`exists (
  select 1 from recurring_occurrences
  where recurring_occurrences.transaction_id = ${transactions.id}
)`;

/**
 * It belongs to a recurrent somebody confirmed. The spending of a proposal or a
 * dismissed one is in no schedule, so the daily rate has to count it.
 */
const isConfirmedRecurrent = sql`exists (
  select 1 from recurring_occurrences as aparicio
  join recurring_series as serie on serie.id = aparicio.series_id
  where aparicio.transaction_id = ${transactions.id}
    and serie.status not in ('suggested', 'dismissed')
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
      income: sql<string>`coalesce(sum(case when ${countedAmount} > 0 then ${countedAmount} else 0 end), 0)`,
      expenses: sql<string>`coalesce(sum(case when ${countedAmount} < 0 then -${countedAmount} else 0 end), 0)`,
      fixedExpenses: sql<string>`coalesce(sum(case when ${countedAmount} < 0 and ${isFixedExpense} then -${countedAmount} else 0 end), 0)`,
      variableExpenses: sql<string>`coalesce(sum(case when ${countedAmount} < 0 and not ${isFixedExpense} then -${countedAmount} else 0 end), 0)`,
      covered: sql<string>`coalesce(sum(case when ${transactions.amount} < 0 then ${coveredPart} else 0 end), 0)`,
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
      covered: toMoneyString(decimal(f.covered)),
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
  /** Spending that linked income covers. It is not in `expenses`. */
  covered: MoneyString;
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
    covered: toMoneyString(total((point) => point.covered ?? "0.00")),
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
 * holds, and not of a confirmed recurrent. Income does not reduce it.
 * The window is the last twelve complete months: the open month is left out,
 * and a month with nothing counts as zero.
 */
export async function variableSpendRate(
  ledgerIds: number[],
  today: string,
  /** Narrows it further. Estalvi leaves out what goes to an investment. */
  only?: SQL,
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
      total: sql<string>`coalesce(sum(case when ${countedAmount} < 0 and not ${isConfirmedRecurrent} then -${countedAmount} else 0 end), 0)`,
    })
    .from(transactions)
    .where(and(baseFilter(ledgerIds, dateFrom, dateTo), only))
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
  const total = sql<string>`sum(abs(${countedAmount}))`;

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
        expenses ? sql`${countedAmount} < 0` : sql`${countedAmount} > 0`,
      ),
    )
    .groupBy(groupId, groupName, groupColor)
    .orderBy(sql`sum(abs(${countedAmount})) desc`)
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

export interface CategoryTrend {
  /** Null for what has no category. */
  id: number | null;
  name: string;
  color: string | null;
  /** One amount per month of the period, in the order of `CategoryTrends.months`. */
  monthly: MoneyString[];
  total: MoneyString;
  perMonth: MoneyString;
  previousPerMonth: MoneyString;
  /** `perMonth` less the previous one. Null when there is nothing to compare with. */
  change: MoneyString | null;
  transactions: number;
  /** Its subcategories, largest first. Empty when it has none in this period. */
  parts: { name: string; amount: MoneyString; transactions: number }[];
}

export interface CategoryTrends {
  /** `YYYY-MM`. */
  months: string[];
  /** The largest first. One that only had spending before is there, at zero. */
  categories: CategoryTrend[];
  total: MoneyString;
  perMonth: MoneyString;
  change: MoneyString | null;
}

const addUp = (rows: { amount: string }[]) =>
  rows.reduce((acc, row) => acc.plus(decimal(row.amount)), ZERO);

/** Each category's months in a range, by the parent category, like `categoryBreakdown`. */
async function categoryMonths(
  ledgerId: number,
  [from, to]: [string, string],
  expenses: boolean,
) {
  const month = sql<string>`substring(${effectiveReportingDate}::text, 1, 7)`;
  const id = sql<number | null>`coalesce(pare.id, ${categories.id})`;
  const name = sql<string | null>`coalesce(pare.name, ${categories.name})`;
  const color = sql<string | null>`coalesce(pare.color, ${categories.color})`;
  // The leaf's name, only when it hangs from a parent.
  const leaf = sql<string | null>`case when pare.id is not null then ${categories.name} end`;
  return db
    .select({
      month,
      id,
      name,
      color,
      leaf,
      amount: sql<string>`sum(abs(${countedAmount}))`,
      transactions: count(transactions.id),
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(sql`categories as pare`, sql`pare.id = ${categories.parentId}`)
    .where(
      and(
        baseFilter([ledgerId], from, to),
        expenses ? sql`${countedAmount} < 0` : sql`${countedAmount} > 0`,
      ),
    )
    .groupBy(month, id, name, color, leaf);
}

/**
 * How each category moves: month by month over `range`, and against `previous`.
 *
 * Both averages divide by the months of `range`, so `previous` has to be as
 * long. When the history does not reach back to its first month there is no
 * comparison at all: a half-empty period would read as everything going up.
 */
export async function categoryTrends(
  ledgerId: number,
  range: [string, string],
  previous: [string, string],
  expenses: boolean,
): Promise<CategoryTrends> {
  const [now, before, [first]] = await Promise.all([
    categoryMonths(ledgerId, range, expenses),
    categoryMonths(ledgerId, previous, expenses),
    db
      .select({ day: sql<string | null>`min(${effectiveReportingDate})::text` })
      .from(transactions)
      .where(baseFilter([ledgerId], null, null)),
  ]);

  const span = monthsInRange(...range);
  const months = Array.from({ length: span }, (_, i) => addMonths(range[0].slice(0, 7), i));
  const comparable = !!first?.day && first.day.slice(0, 7) <= previous[0].slice(0, 7);
  const perMonth = (total: Decimal) => (span === 0 ? ZERO : total.dividedBy(span));
  const change = (total: Decimal, old: Decimal) =>
    comparable ? toMoneyString(perMonth(total).minus(perMonth(old))) : null;

  const known = Map.groupBy([...now, ...(comparable ? before : [])], (row) => row.id);
  const list = [...known].map(([id, [head]]): CategoryTrend => {
    const mine = now.filter((row) => row.id === id);
    const total = addUp(mine);
    const old = addUp(before.filter((row) => row.id === id));
    const leaves = Map.groupBy(mine, (row) => row.leaf);
    return {
      id,
      name: head?.name ?? "Sense classificar",
      color: head?.color ?? null,
      monthly: months.map((month) =>
        toMoneyString(addUp(mine.filter((row) => row.month === month))),
      ),
      total: toMoneyString(total),
      perMonth: toMoneyString(perMonth(total)),
      previousPerMonth: toMoneyString(perMonth(old)),
      change: change(total, old),
      transactions: mine.reduce((acc, row) => acc + row.transactions, 0),
      parts: [...leaves.keys()].some((leaf) => leaf !== null)
        ? [...leaves]
            .map(([leaf, rows]) => ({
              name: leaf ?? "Sense subcategoria",
              amount: toMoneyString(addUp(rows)),
              transactions: rows.reduce((acc, row) => acc + row.transactions, 0),
            }))
            .toSorted((a, b) => decimal(b.amount).comparedTo(decimal(a.amount)))
        : [],
    };
  });

  const total = addUp(now);
  return {
    months,
    categories: list.toSorted((a, b) => decimal(b.total).comparedTo(decimal(a.total))),
    total: toMoneyString(total),
    perMonth: toMoneyString(perMonth(total)),
    change: change(total, addUp(before)),
  };
}

export interface MerchantPart {
  merchantName: string;
  amount: MoneyString;
  transactions: number;
}

/**
 * The merchants where the most was spent. Two merchants that read the same are
 * one line: the bank words that told them apart are not shown.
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

  const total = sql<string>`sum(abs(${countedAmount}))`;

  const rows = await db
    .select({
      merchantName: merchantLabel,
      amount: total,
      transactionCount: count(transactions.id),
    })
    .from(transactions)
    .innerJoin(merchants, eq(merchants.id, transactions.merchantId))
    .where(
      and(
        baseFilter(ledgerIds, dateFrom, dateTo),
        sql`${countedAmount} < 0`,
        isNull(transactions.displayDescription),
      ),
    )
    .groupBy(merchantLabel)
    .orderBy(sql`sum(abs(${countedAmount})) desc`)
    .limit(limit);

  return rows.map((f) => ({
    merchantName: f.merchantName,
    amount: toMoneyString(decimal(f.amount)),
    transactions: f.transactionCount,
  }));
}

/** One line of «On va la despesa», whichever way it is broken down. */
export interface SpendPart {
  name: string;
  color: string | null;
  amount: MoneyString;
  /** Share of the total, from 0 to 1. */
  share: number;
  transactions: number;
}

const sumUp = (parts: { amount: MoneyString; transactions: number }[]) => ({
  amount: parts.reduce((acc, part) => acc.plus(decimal(part.amount)), ZERO),
  transactions: parts.reduce((acc, part) => acc + part.transactions, 0),
});

/**
 * The merchant breakdown, closed so that it sums to the same total as the
 * category one: past `shown` they share a line, and so does the spending with
 * no merchant to name. A masked movement lands in that last line, unnamed.
 */
export function merchantParts(
  merchantList: MerchantPart[],
  byCategory: CategoryPart[],
  shown = 12,
): SpendPart[] {
  const total = sumUp(byCategory);
  const named = sumUp(merchantList);
  const rest = merchantList.slice(shown);

  const lines = merchantList.slice(0, shown).map((part) => ({
    name: part.merchantName,
    amount: decimal(part.amount),
    transactions: part.transactions,
  }));
  if (rest.length > 0) {
    const name = rest.length === 1 ? "1 comerç més" : `${rest.length} comerços més`;
    lines.push({ name, ...sumUp(rest) });
  }
  if (total.transactions > named.transactions) {
    lines.push({
      name: "Sense comerç",
      amount: total.amount.minus(named.amount),
      transactions: total.transactions - named.transactions,
    });
  }

  return lines.map((line) => ({
    name: line.name,
    color: null,
    amount: toMoneyString(line.amount),
    share: total.amount.isZero() ? 0 : line.amount.dividedBy(total.amount).toNumber(),
    transactions: line.transactions,
  }));
}

export interface TaggedMovement {
  tags: string[];
  day: string;
  amount: MoneyString;
  categoryName: string | null;
  color: string | null;
  /** Null when there is none, or when the movement is masked. */
  merchantId: number | null;
  merchantName: string | null;
}

export interface TagReport {
  name: string;
  transactionCount: number;
  /** Positive. */
  expenses: MoneyString;
  income: MoneyString;
  from: string;
  to: string;
  /** Every month from the first movement to the last, the empty ones too. */
  months: { month: string; expenses: MoneyString }[];
  /** The top two categories, and what is left as «Altres». */
  parts: SpendPart[];
  /** Set when several movements all come from this one merchant. */
  onlyMerchant: { id: number; name: string } | null;
}

export interface TagReports {
  tags: TagReport[];
  /** Each movement once, even when it carries two tags. */
  expenses: MoneyString;
}

const spent = (movement: TaggedMovement) =>
  Decimal.max(decimal(movement.amount).negated(), ZERO);
const total = (movements: TaggedMovement[]) =>
  movements.reduce((acc, movement) => acc.plus(spent(movement)), ZERO);

function tagParts(movements: TaggedMovement[], expenses: Decimal): SpendPart[] {
  const outgoing = movements.filter((movement) => spent(movement).isPositive());
  const line = (name: string, color: string | null, group: TaggedMovement[]): SpendPart => ({
    name,
    color,
    amount: toMoneyString(total(group)),
    share: expenses.isZero() ? 0 : total(group).dividedBy(expenses).toNumber(),
    transactions: group.length,
  });

  const groups = [
    ...Map.groupBy(outgoing, (movement) => movement.categoryName ?? "Sense classificar"),
  ].toSorted(([, a], [, b]) => total(b).comparedTo(total(a)));
  const rest = groups.slice(2).flatMap(([, group]) => group);
  return [
    ...groups.slice(0, 2).map(([name, group]) => line(name, group[0]?.color ?? null, group)),
    ...(rest.length > 0 ? [line("Altres", null, rest)] : []),
  ];
}

/** Groups movements by tag, ignoring case as the Moviments filter does. */
export function summariseTags(movements: TaggedMovement[]): TagReports {
  const byTag = new Map<string, { name: string; movements: TaggedMovement[] }>();
  for (const movement of movements) {
    for (const name of movement.tags) {
      const key = name.toLocaleLowerCase("ca");
      const entry = byTag.get(key) ?? { name, movements: [] };
      if (!entry.movements.includes(movement)) entry.movements.push(movement);
      byTag.set(key, entry);
    }
  }

  const tags = [...byTag.values()].map(({ name, movements: own }): TagReport => {
    const days = own.map((movement) => movement.day).toSorted();
    const from = days[0] ?? "";
    const to = days.at(-1) ?? "";
    const byMonth = Map.groupBy(own, (movement) => movement.day.slice(0, 7));
    const months: TagReport["months"] = [];
    for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = addMonths(month, 1)) {
      months.push({ month, expenses: toMoneyString(total(byMonth.get(month) ?? [])) });
    }

    const [first] = own;
    const single =
      own.length > 1 && own.every((movement) => movement.merchantId === first?.merchantId);
    const expenses = total(own);

    return {
      name,
      transactionCount: own.length,
      expenses: toMoneyString(expenses),
      income: toMoneyString(
        own.reduce((acc, m) => acc.plus(Decimal.max(decimal(m.amount), ZERO)), ZERO),
      ),
      from,
      to,
      months,
      parts: tagParts(own, expenses),
      onlyMerchant:
        single && first?.merchantId != null
          ? { id: first.merchantId, name: first.merchantName ?? "" }
          : null,
    };
  });

  return {
    tags: tags.toSorted(
      (a, b) =>
        decimal(b.expenses).comparedTo(decimal(a.expenses)) || a.name.localeCompare(b.name),
    ),
    expenses: toMoneyString(total(movements)),
  };
}

/**
 * What Informes › Etiquetes shows. It takes the movements Moviments lists for a
 * tag (all but the transfers, by booking date), so the count on a card is the
 * number of rows its link opens.
 */
export async function tagReports(ledgerId: number): Promise<TagReports> {
  const visibleMerchant = sql`coalesce(${transactions.displayDescription}, '') = ''`;
  const rows = await db
    .select({
      tags: transactions.tags,
      day: transactions.bookingDate,
      amount: countedAmount,
      categoryName: categories.name,
      color: categories.color,
      merchantId: sql<number | null>`case when ${visibleMerchant} then ${merchants.id} end`,
      merchantName: sql<string | null>`case when ${visibleMerchant} then ${merchantLabel} end`,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .where(
      and(
        eq(transactions.ledgerId, ledgerId),
        isNull(transactions.transferGroupId),
        sql`cardinality(${transactions.tags}) > 0`,
      ),
    );
  return summariseTags(rows);
}

export interface MonthToDate {
  /** `YYYY-MM-DD`, the first day of the month and today. */
  range: [string, string];
  expenses: MoneyString;
  fixedExpenses: MoneyString;
  variableExpenses: MoneyString;
  /** Spending that linked income covers. It is not in `expenses`. */
  covered: MoneyString;
  /** What an average month cost, over the last twelve complete ones. */
  monthlyAverage: MoneyString;
  categories: CategoryPart[];
}

/** The open month so far. The same queries as Informes, over the same days. */
export async function monthToDate(ledgerId: number, today: string): Promise<MonthToDate> {
  const [first] = monthBounds(today);
  const averageFrom = `${addMonths(today.slice(0, 7), -12)}-01`;
  const averageTo = addDays(first, -1);
  const [open, closed, parts] = await Promise.all([
    monthlySeries([ledgerId], first, today),
    monthlySeries([ledgerId], averageFrom, averageTo),
    categoryBreakdown([ledgerId], first, today, true, Number.MAX_SAFE_INTEGER),
  ]);
  const figures = periodFigures(open, first, today);
  const year = periodFigures(closed, averageFrom, averageTo);

  return {
    range: [first, today],
    expenses: figures.expenses,
    fixedExpenses: figures.fixedExpenses,
    variableExpenses: figures.variableExpenses,
    covered: figures.covered,
    monthlyAverage: toMoneyString(decimal(year.expenses).dividedBy(year.months)),
    categories: parts,
  };
}

export interface UsualByNow {
  name: string;
  color: string | null;
  amount: MoneyString;
  /** What it had cost by this day in an average month. Null without history. */
  usual: MoneyString | null;
}

export interface VariableByNow extends Pick<UsualByNow, "amount" | "usual"> {
  /** Top-level categories with spending this month, largest first. */
  categories: UsualByNow[];
}

/**
 * This month's variable spending next to the same days of an average month.
 *
 * Up to twelve complete months, from the first one with movements. On the last
 * day of a short month the longer ones count whole, or the 31st would be lost.
 */
export async function variableByNow(ledgerId: number, today: string): Promise<VariableByNow> {
  const current = today.slice(0, 7);
  const start = addMonths(current, -12);
  const day = Number(today.slice(8, 10));
  const until = day === daysInMonth(current) ? 31 : day;
  const month = sql<string>`substring(${effectiveReportingDate}::text, 1, 7)`;
  const name = sql<string | null>`coalesce(pare.name, ${categories.name})`;
  const color = sql<string | null>`coalesce(pare.color, ${categories.color})`;

  const [rows, history] = await Promise.all([
    db
      .select({ month, name, color, amount: sql<string>`sum(-${countedAmount})` })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .leftJoin(sql`categories as pare`, sql`pare.id = ${categories.parentId}`)
      .where(
        and(
          baseFilter([ledgerId], `${start}-01`, today),
          sql`${countedAmount} < 0`,
          sql`not ${isFixedExpense}`,
          sql`extract(day from ${effectiveReportingDate}) <= ${until}`,
        ),
      )
      .groupBy(month, name, color),
    monthlySeries([ledgerId], `${start}-01`, addDays(`${current}-01`, -1)),
  ]);

  const oldest = history[0]?.periode;
  const months = oldest === undefined ? 0 : monthsInRange(`${oldest}-01`, `${current}-01`) - 1;
  const figures = (own: typeof rows) => {
    const past = own.filter((row) => row.month !== current);
    const now = own.filter((row) => row.month === current);
    return {
      amount: toMoneyString(addUp(now)),
      usual: months === 0 ? null : toMoneyString(addUp(past).dividedBy(months)),
    };
  };

  return {
    ...figures(rows),
    categories: [...Map.groupBy(rows, (row) => row.name).entries()]
      .map(([label, own]) => ({
        name: label ?? "Sense classificar",
        color: own[0]?.color ?? null,
        ...figures(own),
      }))
      .filter((row) => decimal(row.amount).isPositive() && !decimal(row.amount).isZero())
      .toSorted((a, b) => decimal(b.amount).comparedTo(decimal(a.amount))),
  };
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

  const [row] = await db
    .select({
      income: sql<string>`coalesce(sum(case when ${countedAmount} > 0 then ${countedAmount} else 0 end), 0)`,
      expenses: sql<string>`coalesce(sum(case when ${countedAmount} < 0 then -${countedAmount} else 0 end), 0)`,
      traspassos: sql<string>`coalesce(sum(case when ${otherWorkspace} then ${countedAmount} else 0 end), 0)`,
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

/** The same, for what linked income covers. Null when there is nothing. */
export function describeCovered(covered: MoneyString): string | null {
  return decimal(covered).isZero()
    ? null
    : `Hi ha ${balance(covered)} d'imprevistos coberts, que no són ni a les despeses ni als ingressos.`;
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
