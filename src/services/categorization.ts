/**
 * Setting a transaction's category because a person said so.
 *
 * It is the decision that **nothing else touches**: no later classification
 * pass will change it again. That is all
 * `category_source = "user"` means, and that is why the four fields that say
 * it go together in one place: they were written by hand four times inside
 * the same route file, and changing the policy meant finding them all.
 */

import { and, eq, inArray, isNull } from "drizzle-orm";

import { db, type Transactor } from "../db/client.ts";
import { merchants, transactions } from "../db/schema/index.ts";
import { NotFoundError } from "../lib/http.ts";
import { rememberMerchantChoice } from "./merchants.ts";
import { refreshReportingDate, refreshReportingDatesWhere } from "./reporting-date.ts";

/** What «a person decided it» means. */
export const HUMAN_DECISION = {
  categorySource: "user",
  categoryConfidence: 1,
  needsReview: false,
} as const;

export interface CategorizeOptions {
  /** Remember it for this merchant's future transactions. Existing ones are never touched. */
  rememberMerchant?: boolean;
}

/**
 * Sets the category on a transaction, with whatever follows from it.
 *
 * Everything goes inside a transaction: if the merchant memory is written and
 * transaction is not —or the other way round— the workspace says two different things.
 */
export async function categorizeTransaction(
  transactionId: number,
  row: { merchantId: number | null },
  categoryId: number | null,
  options: CategorizeOptions = {},
): Promise<{ alsoApplied: number }> {
  return db.transaction(async (tx) => {
    await tx
      .update(transactions)
      .set({ categoryId, ...HUMAN_DECISION })
      .where(eq(transactions.id, transactionId));

    await refreshReportingDate(transactionId, tx);

    if (options.rememberMerchant !== true || row.merchantId === null) {
      return { alsoApplied: 0 };
    }
    await rememberMerchantFromRow(tx, row.merchantId, categoryId);
    if (categoryId === null) return { alsoApplied: 0 };

    // The rule reaches what is still waiting with no category. A movement that
    // already has one is never rewritten.
    const waiting = and(
      eq(transactions.merchantId, row.merchantId),
      eq(transactions.needsReview, true),
      isNull(transactions.categoryId),
    );
    const applied = await tx
      .update(transactions)
      .set({
        categoryId,
        categorySource: "merchant",
        categoryConfidence: 1,
        needsReview: false,
      })
      .where(waiting)
      .returning({ id: transactions.id });
    if (applied.length > 0) {
      await refreshReportingDatesWhere(
        inArray(
          transactions.id,
          applied.map((other) => other.id),
        ),
        tx,
      );
    }
    return { alsoApplied: applied.length };
  });
}

/**
 * The same, for several transactions at once.
 *
 * **All or nothing**: if any id is not from the workspace, none is applied.
 * A half-done request would leave whoever made it not knowing what changed.
 */
export async function categorizeBulk(
  transactionIds: number[],
  ledgerId: number,
  categoryId: number | null,
  options: { rememberMerchant?: boolean } = {},
): Promise<{ applied: number }> {
  const requested = [...new Set(transactionIds)];

  return db.transaction(async (tx) => {
    const mine = await tx
      .select({ id: transactions.id, merchantId: transactions.merchantId })
      .from(transactions)
      .where(and(eq(transactions.ledgerId, ledgerId), inArray(transactions.id, requested)));

    if (mine.length !== requested.length) {
      throw new NotFoundError("No s'ha trobat");
    }

    const ids = mine.map((m) => m.id);

    await tx
      .update(transactions)
      .set({ categoryId, ...HUMAN_DECISION })
      .where(inArray(transactions.id, ids));

    await refreshReportingDatesWhere(inArray(transactions.id, ids), tx);

    if (options.rememberMerchant === true) {
      const merchantIds = [
        ...new Set(mine.map((m) => m.merchantId).filter((x): x is number => x !== null)),
      ];
      for (const merchantId of merchantIds) {
        await rememberMerchantFromRow(tx, merchantId, categoryId);
      }
    }

    return { applied: mine.length };
  });
}

async function rememberMerchantFromRow(
  tx: Transactor,
  merchantId: number,
  categoryId: number | null,
): Promise<void> {
  const [merchant] = await tx
    .select()
    .from(merchants)
    .where(eq(merchants.id, merchantId))
    .limit(1);
  if (!merchant) return;
  await rememberMerchantChoice(merchant, categoryId, tx);
}
