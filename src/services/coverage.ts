/**
 * Whether what comes into an espai every month pays for what it costs.
 *
 * The cost is what was really spent, spread over the months it took: a bill
 * that comes once a year weighs a twelfth every month, so the month it lands on
 * is not a surprise. Money sent to another espai is not a cost of this one.
 */

import { and, eq, min, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import { categories, transactions, type Cadence } from "../db/schema/index.ts";
import { Decimal, money, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { addDays, addMonths } from "../lib/time.ts";
import { seriesOfClosedAccounts } from "./connections.ts";
import { countableTransactions, countedAmount } from "./filters.ts";
import { listSeries, seriesHistories } from "./recurring-list.ts";
import { effectiveReportingDate } from "./reporting-date.ts";
import { monthsInRange } from "./reports.ts";

/** How many times a year each cadence comes. */
const PER_YEAR: Record<Cadence, number> = {
  weekly: 52,
  biweekly: 26,
  monthly: 12,
  bimonthly: 6,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
};

/** A series' amount as a monthly figure, from its cadence and not from its days. */
export function perMonth(amount: MoneyString, cadence: Cadence): Decimal {
  return money(amount).times(PER_YEAR[cadence]).dividedBy(12);
}

export interface Inflow {
  id: number;
  label: string;
  /** It comes from another espai, which is never named. */
  isContribution: boolean;
  monthly: MoneyString;
  /** This month's, when it is here or due. */
  thisMonth: { day: string; amount: MoneyString; state: "arrived" | "due" | "late" } | null;
}

export interface CostGroup {
  /** Null for what nobody has filed. */
  name: string | null;
  color: string | null;
  monthly: MoneyString;
}

export interface Coverage {
  /** Complete months the cost is taken from, up to twelve. Zero: too soon to say. */
  months: number;
  /** Confirmed income, largest first. */
  inflows: Inflow[];
  income: MoneyString;
  /** What an average month costs, and how much of it are bills of once or twice a year. */
  cost: MoneyString;
  yearlyBills: MoneyString;
  /** The same cost by group of categories, largest first. */
  groups: CostGroup[];
  /** Income minus cost. */
  gap: MoneyString;
  /** What should come in every month, in whole euros. */
  recommended: MoneyString;
  /** Months of cost the balance pays for. Null when nothing is spent. */
  cushion: number | null;
}

const FEW_DAYS = 3;

async function inflowsOf(ledgerId: number, today: string): Promise<Inflow[]> {
  const [active, closed] = await Promise.all([
    listSeries(ledgerId, { statuses: ["active"] }),
    seriesOfClosedAccounts(ledgerId),
  ]);
  const income = active.filter(
    (series) =>
      money(series.expectedAmount).isPositive() &&
      series.includeInForecast &&
      !closed.has(series.id),
  );
  const histories = await seriesHistories(ledgerId, income);
  const first = `${today.slice(0, 7)}-01`;
  const last = addDays(`${addMonths(today.slice(0, 7), 1)}-01`, -1);

  return income
    .map((series): Inflow => {
      const arrived = histories
        .get(series.id)
        ?.charges.find(({ day }) => day >= first && day <= last);
      const due = series.nextExpectedDate;
      return {
        id: series.id,
        label: series.label,
        isContribution: series.isContribution,
        monthly: toMoneyString(perMonth(series.expectedAmount, series.cadence)),
        thisMonth: arrived
          ? { day: arrived.day, amount: arrived.amount, state: "arrived" }
          : due !== null && due <= last
            ? {
                day: due,
                amount: series.expectedAmount,
                state: addDays(due, FEW_DAYS) < today ? "late" : "due",
              }
            : null,
      };
    })
    .toSorted((a, b) => money(b.monthly).comparedTo(money(a.monthly)));
}

/** The expense belongs to a series that comes once or twice a year. */
const isYearly = sql`exists (
  select 1 from recurring_occurrences as aparicio
  join recurring_series as serie on serie.id = aparicio.series_id
  where aparicio.transaction_id = ${transactions.id}
    and serie.cadence in ('annual', 'semiannual')
)`;

const total = (when = sql`true`) =>
  sql<string>`coalesce(sum(case when ${when} then -${countedAmount} else 0 end), 0)`;

/** The last complete months, never before the first one that is whole. */
async function costRange(ledgerId: number, today: string): Promise<[string, string]> {
  const current = today.slice(0, 7);
  const [row] = await db
    .select({ day: min(effectiveReportingDate) })
    .from(transactions)
    .where(countableTransactions({ workspaces: ledgerId, crossWorkspace: true }));
  const year = addMonths(current, -12);
  // The month an account was connected in is rarely all there.
  const whole = row?.day ? addMonths(row.day.slice(0, 7), 1) : current;
  return [`${whole > year ? whole : year}-01`, addDays(`${current}-01`, -1)];
}

export async function coverage(
  ledgerId: number,
  balance: MoneyString,
  today: string,
): Promise<Coverage> {
  const [from, to] = await costRange(ledgerId, today);
  const spending = countableTransactions({
    workspaces: ledgerId,
    des: from,
    to,
    onlyExpenses: true,
  });
  const name = sql<string | null>`coalesce(pare.name, ${categories.name})`;
  const color = sql<string | null>`coalesce(pare.color, ${categories.color})`;
  const [inflows, [spent], groups] = await Promise.all([
    inflowsOf(ledgerId, today),
    db
      .select({
        all: total(),
        yearly: total(isYearly),
      })
      .from(transactions)
      .where(spending),
    db
      .select({ name, color, amount: total() })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .leftJoin(sql`categories as pare`, sql`pare.id = ${categories.parentId}`)
      .where(and(spending, sql`${countedAmount} < 0`))
      .groupBy(name, color)
      .orderBy(sql`sum(-${countedAmount}) desc`),
  ]);

  const months = monthsInRange(from, to);
  const mean = (amount: string | undefined) =>
    money(toMoneyString(months === 0 ? ZERO : money(amount ?? "0").dividedBy(months)));
  const cost = mean(spent?.all);
  const yearly = mean(spent?.yearly);
  const income = inflows.reduce((acc, inflow) => acc.plus(money(inflow.monthly)), ZERO);

  return {
    months,
    inflows,
    income: toMoneyString(income),
    cost: toMoneyString(cost),
    yearlyBills: toMoneyString(yearly),
    groups:
      months === 0
        ? []
        : groups.map((group) => ({
            name: group.name,
            color: group.color,
            monthly: toMoneyString(mean(group.amount)),
          })),
    gap: toMoneyString(income.minus(cost)),
    recommended: toMoneyString(cost.toDecimalPlaces(0, Decimal.ROUND_UP)),
    cushion: cost.isZero()
      ? null
      : Math.max(0, money(balance).dividedBy(cost).toDecimalPlaces(1).toNumber()),
  };
}
