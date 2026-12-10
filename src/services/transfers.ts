/**
 * Pairing of transfers between accounts this installation knows.
 *
 * Moving money between two of those accounts is neither income nor expense.
 * When the two accounts are in the same workspace, the pair disappears from
 * the reports entirely. When they are in different workspaces, each side
 * still leaves income and expenses, and the report shows it on its own
 * Traspassos line. A payment to someone else has no second leg here, so it
 * stays spending: the bank's word «transferència» is not the rule.
 *
 * The debit we start from belongs to `ledgerId`. The credit can sit in any
 * workspace. The classification job calls this once per workspace, so a
 * cross-workspace pair is found from the side the money left.
 */

import { and, asc, eq, gte, isNull } from "drizzle-orm";

import { db } from "../db/client.ts";
import { transactions } from "../db/schema/index.ts";
import { money } from "../lib/money.ts";
import { addDays, daysBetween, todayLocal } from "../lib/time.ts";
import { transferCategory } from "./classification.ts";

/** Margin in days between the debit of one account and the credit of the other. */
const MATCH_WINDOW_DAYS = 3;

interface Candidate {
  id: number;
  ledgerId: number;
  accountId: number;
  bookingDate: string;
  amount: string;
  categoryId: number | null;
}

/**
 * Pairs equivalent debits and credits.
 *
 * Every still-unpaired booked row is a candidate. `lookbackDays` limits that
 * scan when a caller asks; the nightly job does not, so a report of twelve
 * months cannot keep a pair that is older than the old 120-day window.
 */
export async function detectTransfers(
  ledgerId: number,
  lookbackDays?: number,
): Promise<number> {
  const dateFrom = lookbackDays === undefined ? null : addDays(todayLocal(), -lookbackDays);

  const rows = await db
    .select({
      id: transactions.id,
      ledgerId: transactions.ledgerId,
      accountId: transactions.accountId,
      bookingDate: transactions.bookingDate,
      amount: transactions.amount,
      categoryId: transactions.categoryId,
    })
    .from(transactions)
    // `is_excluded` is not a detail: pairing an excluded transaction would
    // write the group **on the other leg** and take it out of the reports
    // without anyone asking.
    .where(
      and(
        eq(transactions.status, "booked"),
        isNull(transactions.transferGroupId),
        eq(transactions.isExcluded, false),
        dateFrom === null ? undefined : gte(transactions.bookingDate, dateFrom),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));

  const candidates: Candidate[] = [];
  for (const row of rows) {
    if (row.ledgerId === null) continue;
    candidates.push({ ...row, ledgerId: row.ledgerId });
  }

  const debits = candidates.filter(
    (c) => c.ledgerId === ledgerId && money(c.amount).isNegative(),
  );
  const entries = candidates.filter((c) => money(c.amount).isPositive());
  if (debits.length === 0 || entries.length === 0) return 0;

  const categoryIds = new Map<number, number | null>();
  const categoryFor = async (owner: number): Promise<number | null> => {
    const known = categoryIds.get(owner);
    if (known !== undefined) return known;
    const category = await transferCategory(owner);
    const id = category?.id ?? null;
    categoryIds.set(owner, id);
    return id;
  };

  const spent = new Set<number>();
  let pairs = 0;

  for (const output of debits) {
    if (spent.has(output.id)) continue;

    const counterparty = findCounterparty(output, entries, spent);
    if (counterparty === null) continue;

    const group = crypto.randomUUID().replace(/-/g, "").slice(0, 32);

    // **Both legs, or neither.** If only one is labelled, the reports leave
    // the debit out and go on counting the credit: the month comes out wrong
    // by the whole amount and looks right. And it no longer repairs itself,
    // because the orphan leg has a `transfer_group_id` and this query only
    // looks at those with an empty one.
    await db.transaction(async (tx) => {
      for (const item of [output, counterparty]) {
        // Typed with the table: that way a mistake in a field name does not
        // compile, instead of being written silently.
        const changes: Partial<typeof transactions.$inferInsert> = { transferGroupId: group };

        // Only a leg with no category gets the transfer one, and it gets the
        // category of **its own** workspace. Whatever is already categorized
        // is never edited.
        const categoryId = await categoryFor(item.ledgerId);
        if (categoryId !== null && item.categoryId === null) {
          changes.categoryId = categoryId;
          changes.categorySource = "rule";
          changes.categoryConfidence = 1;
          changes.needsReview = false;
        }

        await tx.update(transactions).set(changes).where(eq(transactions.id, item.id));
      }
    });

    spent.add(output.id);
    spent.add(counterparty.id);
    pairs += 1;
  }

  if (pairs > 0) {
    console.info(`[traspassos] ${pairs} aparellats des de l'espai ${ledgerId}`);
  }
  return pairs;
}

/**
 * The credit leg that pairs with a given debit leg.
 *
 * It has to be on a **different account**, for the same amount with the sign
 * flipped, and inside the window; if there is more than one, the closest in
 * time wins.
 */
function findCounterparty(
  debit: Candidate,
  credits: Candidate[],
  used: Set<number>,
): Candidate | null {
  const target = money(debit.amount).negated();
  let best: Candidate | null = null;
  let bestDistance = MATCH_WINDOW_DAYS + 1;

  for (const credit of credits) {
    if (used.has(credit.id) || credit.id === debit.id) continue;
    // Within the same account it is not a transfer.
    if (credit.accountId === debit.accountId) continue;
    if (!money(credit.amount).equals(target)) continue;

    const distance = Math.abs(daysBetween(debit.bookingDate, credit.bookingDate));
    if (distance > MATCH_WINDOW_DAYS) continue;

    if (distance < bestDistance) {
      best = credit;
      bestDistance = distance;
    }
  }

  return best;
}
