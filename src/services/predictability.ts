/**
 * Previsibilitat: how much of what an espai spent was foreseen.
 *
 * The rules, without the database, are in `predictability-rules.ts`. Here each
 * expense gets what was expected of it, from the charges before it. The total
 * of a month is the one of Informes.
 */

import { asc, eq, min, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  recurringOccurrences,
  recurringSeries,
  transactions,
  type AmountMode,
} from "../db/schema/index.ts";
import { money, toMoneyString, type MoneyString } from "../lib/money.ts";
import { addMonths } from "../lib/time.ts";
import { countableTransactions, countedAmount } from "./filters.ts";
import { predictability, type Expense, type Predictability } from "./predictability-rules.ts";
import { AVERAGE_CHARGES, medianAmount } from "./recurring.ts";
import { effectiveReportingDate } from "./reporting-date.ts";
import { followedUtilities } from "./utilities.ts";
import { expectedOf } from "./utility-rules.ts";

interface SeriesOf {
  id: number;
  amountMode: AmountMode;
  isPaused: boolean;
}

/** The confirmed recurrent of each movement. A live one wins over a paused one. */
async function seriesByMovement(ledgerId: number): Promise<Map<number, SeriesOf>> {
  const rows = await db
    .select({
      transactionId: recurringOccurrences.transactionId,
      id: recurringSeries.id,
      amountMode: recurringSeries.amountMode,
      isPaused: sql<boolean>`(${recurringSeries.status} = 'active' and not ${recurringSeries.includeInForecast})`,
    })
    .from(recurringOccurrences)
    .innerJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
    .where(
      sql`${recurringSeries.ledgerId} = ${ledgerId} and ${recurringSeries.status} not in ('suggested', 'dismissed')`,
    )
    .orderBy(asc(recurringSeries.id));
  const found = new Map<number, SeriesOf>();
  for (const { transactionId, ...series } of rows) {
    if (found.get(transactionId)?.isPaused !== false) found.set(transactionId, series);
  }
  return found;
}

/** What the next charge was expected to be, the way the forecast would put it. */
function usualOf(mode: AmountMode, before: MoneyString[]): MoneyString | null {
  const last = before.at(-1);
  if (last === undefined) return null;
  return mode === "average"
    ? toMoneyString(medianAmount(before.slice(-AVERAGE_CHARGES)))
    : last;
}

export async function workspacePredictability(
  ledgerId: number,
  today: string,
): Promise<Predictability> {
  const current = today.slice(0, 7);
  const [rows, series, utilities, [oldest]] = await Promise.all([
    db
      .select({
        id: transactions.id,
        day: sql<string>`${effectiveReportingDate}::text`,
        amount: sql<string>`(-${countedAmount})::text`,
        charged: sql<string>`(-${transactions.amount})::text`,
      })
      .from(transactions)
      .where(countableTransactions({ workspaces: ledgerId, onlyExpenses: true }))
      .orderBy(asc(transactions.bookingDate), asc(transactions.id)),
    seriesByMovement(ledgerId),
    followedUtilities(ledgerId, today),
    db
      .select({ day: min(effectiveReportingDate) })
      .from(transactions)
      .where(countableTransactions({ workspaces: ledgerId, crossWorkspace: true })),
  ]);

  const utilityGuess = new Map<number, MoneyString>();
  for (const { bills, every } of utilities) {
    for (const bill of bills) {
      const guess = expectedOf(bills, bill, every);
      if (guess !== null) utilityGuess.set(bill.id, guess.amount);
    }
  }

  const charges = new Map<number, MoneyString[]>();
  const expenses = rows.flatMap(({ charged, ...row }): Expense[] => {
    const own = series.get(row.id);
    const before = own ? (charges.get(own.id) ?? []) : [];
    if (own) charges.set(own.id, [...before, toMoneyString(money(charged))]);
    // Somebody else paid it all: it is no spending, but the next charge follows it.
    if (money(row.amount).isZero()) return [];
    if (own?.isPaused) return [{ ...row, kind: "paused", expected: null }];
    const guess = utilityGuess.get(row.id);
    if (guess !== undefined) return [{ ...row, kind: "bill", expected: guess }];
    if (!own) return [{ ...row, kind: "habitual", expected: null }];
    return [{ ...row, kind: "bill", expected: usualOf(own.amountMode, before) }];
  });

  // The month an account was connected in is rarely all there.
  const firstWhole = oldest?.day ? addMonths(oldest.day.slice(0, 7), 1) : current;
  return predictability(expenses, firstWhole, current);
}
