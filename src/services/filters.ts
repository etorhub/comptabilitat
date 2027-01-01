/**
 * What counts as a real transaction.
 *
 * A transaction only adds to the reports, the forecast and the recurring
 * detection if it meets **all** of these conditions:
 *
 *   - it belongs to the workspace being looked at;
 *   - it is booked (`booked`), not pending;
 *   - it is not part of a transfer between accounts this installation holds
 *     (same workspace or not), which only moves the money around. A payment
 *     to someone else has no second leg, so it stays;
 *   - and nobody has excluded it by hand.
 *
 * **This lives in a single place on purpose.** There were five copies written
 * by hand and they did not all say the same: the transfers one forgot
 * `is_excluded`, and that is why an excluded transaction could enter a pair
 * and take the other leg out of the reports without anyone asking. If one day
 * what counts has to change, it changes here.
 */

import { and, eq, gte, inArray, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";

import { transactions } from "../db/schema/index.ts";
import { effectiveReportingDate } from "./reporting-date.ts";

/** The other leg of the pair is in another workspace. */
export const otherWorkspace = sql`exists (
  select 1 from transactions as altre
  where altre.transfer_group_id = ${transactions.transferGroupId}
    and altre.ledger_id <> ${transactions.ledgerId}
)`;

/**
 * How much of this movement is matched with another in `expense_covers`: of an
 * expense, what linked income pays; of an income, what it pays of expenses.
 * Without a sign.
 *
 * A link only counts while both sides do. Leaving one out of the reports, or
 * finding out that the income came from an account of this same workspace, has
 * to give the other side its whole amount back.
 *
 * The columns are written out because Drizzle drops the table's name from a
 * selected expression, and `id` alone would mean the one of the subquery.
 */
export const coveredPart = sql<string>`coalesce((
  select sum(lligam.amount)
  from expense_covers as lligam
  join transactions as despesa on despesa.id = lligam.expense_id
  join transactions as ingres on ingres.id = lligam.income_id
  where transactions.id in (lligam.expense_id, lligam.income_id)
    and despesa.ledger_id = ingres.ledger_id
    and despesa.status = 'booked' and ingres.status = 'booked'
    and not despesa.is_excluded and not ingres.is_excluded
    and despesa.transfer_group_id is null
    and (ingres.transfer_group_id is null or exists (
      select 1 from transactions as altre
      where altre.transfer_group_id = ingres.transfer_group_id
        and altre.ledger_id <> ingres.ledger_id
    ))
), 0)`;

/**
 * What a movement adds to income or to spending: its amount, signed, without
 * the part that is covered or that covers. Every sum of income or spending
 * uses this one. Balances, bills and lists of movements use the bank's amount.
 */
export const countedAmount = sql<string>`(
  sign(transactions.amount) * greatest(abs(transactions.amount) - ${coveredPart}, 0)
)`;

export interface FilterOptions {
  /** One workspace or several. */
  workspaces: number | number[];
  /** From this date, inclusive. */
  des?: string | null;
  /** Up to this date, inclusive. */
  to?: string | null;
  /** Only the ones that take money out. */
  onlyExpenses?: boolean;
  /**
   * Also the transfers with another workspace. They are neither income nor
   * spending, but they do change what this workspace has.
   */
  crossWorkspace?: boolean;
}

export function countableTransactions(options: FilterOptions): SQL | undefined {
  const workspaces = Array.isArray(options.workspaces)
    ? options.workspaces
    : [options.workspaces];

  const parts: (SQL | undefined)[] = [
    inArray(transactions.ledgerId, workspaces),
    eq(transactions.status, "booked"),
    options.crossWorkspace === true
      ? or(isNull(transactions.transferGroupId), otherWorkspace)
      : isNull(transactions.transferGroupId),
    eq(transactions.isExcluded, false),
  ];

  // Reports use the accounting date, not the bank's booking date: a salary
  // that lands on the 28th can belong to the next month.
  if (options.des != null) parts.push(gte(effectiveReportingDate, options.des));
  if (options.to != null) parts.push(lte(effectiveReportingDate, options.to));
  if (options.onlyExpenses === true) parts.push(lt(transactions.amount, "0"));

  return and(...parts);
}
