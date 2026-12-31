/**
 * A recurrent that starts from a movement somebody picked.
 *
 * The movements of one merchant, category and direction are the same bill, as
 * the detector sees them, so they are offered once and linked together. The
 * movements themselves are never touched.
 *
 * A masked movement only goes with others that carry the same alias: put next
 * to the visible ones of its merchant, the count would tell what it hides.
 */

import { and, asc, eq, exists, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  CADENCE_DAYS,
  recurringOccurrences,
  recurringSeries,
  transactions,
  type Cadence,
} from "../db/schema/index.ts";
import { ConflictError, NotFoundError } from "../lib/http.ts";
import { money, type MoneyString } from "../lib/money.ts";
import { addDays, todayLocal } from "../lib/time.ts";
import { countableTransactions } from "./filters.ts";
import { cadenceOf, createSeriesManual, signatureOf } from "./recurring.ts";
import {
  listTransactions,
  transactionInWorkspace,
  type TransactionsFilters,
  type TransactionView,
} from "./transactions.ts";

/** How many movements are read to find the bills in them. */
const READ = 300;

interface Charge {
  id: number;
  day: string;
  amount: MoneyString;
}

/** What a movement says about the recurrent it would start. */
export interface PickedBill {
  transactionId: number;
  label: string;
  /** Null when the movement has no category: the person chooses one. */
  categoryId: number | null;
  categoryName: string | null;
  merchantId: number | null;
  /** Of the last charge, signed. */
  amount: MoneyString;
  /** Oldest first. The picked movement is one of them. */
  charges: Charge[];
  lastDay: string;
  cadence: Cadence;
  nextDate: string;
  /** The confirmed recurrent that already follows it. */
  series: { id: number; label: string } | null;
}

function billKey(m: TransactionView): string {
  const direction = money(m.amount).isNegative() ? "out" : "in";
  const who = m.merchantId === null ? `x${m.id}` : `m${m.merchantId}`;
  return [m.categoryId ?? "-", who, direction, m.isMasked ? m.description : ""].join("|");
}

/** The charges of the same bill, oldest first, without those of another confirmed recurrent. */
async function chargesLike(ledgerId: number, m: TransactionView): Promise<Charge[]> {
  if (m.merchantId === null) return [{ id: m.id, day: m.bookingDate, amount: m.amount }];
  const alias = sql`coalesce(${transactions.displayDescription}, '')`;
  return db
    .select({
      id: transactions.id,
      day: transactions.bookingDate,
      amount: transactions.amount,
    })
    .from(transactions)
    .where(
      and(
        countableTransactions({ workspaces: ledgerId }),
        eq(transactions.merchantId, m.merchantId),
        m.categoryId === null
          ? isNull(transactions.categoryId)
          : eq(transactions.categoryId, m.categoryId),
        money(m.amount).isNegative()
          ? sql`${transactions.amount} < 0`
          : sql`${transactions.amount} > 0`,
        eq(alias, m.isMasked ? m.description : ""),
        or(
          eq(transactions.id, m.id),
          notExists(
            db
              .select({ id: recurringOccurrences.id })
              .from(recurringOccurrences)
              .innerJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
              .where(
                and(
                  eq(recurringOccurrences.transactionId, transactions.id),
                  eq(recurringSeries.status, "active"),
                ),
              ),
          ),
        ),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));
}

/** The confirmed recurrent that has the movement, or that the detector would give it to. */
async function confirmedSeries(ledgerId: number, m: TransactionView) {
  const linked = exists(
    db
      .select({ id: recurringOccurrences.id })
      .from(recurringOccurrences)
      .where(
        and(
          eq(recurringOccurrences.seriesId, recurringSeries.id),
          eq(recurringOccurrences.transactionId, m.id),
        ),
      ),
  );
  const [found] = await db
    .select({ id: recurringSeries.id, label: recurringSeries.label })
    .from(recurringSeries)
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        eq(recurringSeries.status, "active"),
        m.categoryId === null
          ? linked
          : or(
              linked,
              eq(recurringSeries.signature, signatureOf(m.categoryId, m.merchantId, m.amount)),
            ),
      ),
    )
    .limit(1);
  return found ?? null;
}

async function billOf(ledgerId: number, m: TransactionView): Promise<PickedBill> {
  const [charges, series] = await Promise.all([
    chargesLike(ledgerId, m),
    confirmedSeries(ledgerId, m),
  ]);
  const last = charges.at(-1) ?? { id: m.id, day: m.bookingDate, amount: m.amount };
  const cadence = cadenceOf(charges.map(({ day }) => day)) ?? "monthly";
  const today = todayLocal();
  let nextDate = addDays(last.day, CADENCE_DAYS[cadence]);
  while (nextDate < today) nextDate = addDays(nextDate, CADENCE_DAYS[cadence]);
  return {
    transactionId: m.id,
    label: m.merchantName ?? m.description,
    categoryId: m.categoryId,
    categoryName: m.categoryName,
    merchantId: m.merchantId,
    amount: last.amount,
    charges,
    lastDay: last.day,
    cadence,
    nextDate,
    series,
  };
}

const canStart = (m: TransactionView) =>
  m.status === "booked" &&
  !m.isExcluded &&
  m.transferGroupId === null &&
  !money(m.amount).isZero();

/** The bills among the movements of a search, most recent first, each one once. */
export async function searchBills(
  ledgerId: number,
  filters: Omit<TransactionsFilters, "limit" | "offset">,
  limit: number,
): Promise<PickedBill[]> {
  const { items } = await listTransactions(ledgerId, {
    ...filters,
    includeTransfers: false,
    limit: READ,
    offset: 0,
  });
  const bills = new Map<string, TransactionView>();
  for (const item of items) {
    if (!canStart(item)) continue;
    const key = billKey(item);
    if (!bills.has(key)) bills.set(key, item);
  }
  return Promise.all([...bills.values()].slice(0, limit).map((m) => billOf(ledgerId, m)));
}

/** The bill of one movement. One that cannot start a recurrent does not exist here. */
export async function pickedBill(ledgerId: number, transactionId: number): Promise<PickedBill> {
  const movement = await transactionInWorkspace(transactionId, ledgerId);
  if (!canStart(movement)) throw new NotFoundError("Aquest moviment no existeix");
  return billOf(ledgerId, movement);
}

export interface PickedSeriesData {
  label: string;
  /** Only used when the movement has none. */
  categoryId: number;
  cadence: Cadence;
  /** Without its sign: the direction is the movement's. */
  amount: MoneyString;
  nextExpectedDate: string;
}

/**
 * Starts a recurrent from a bill and links its charges. A proposal or a
 * dismissed series of the same bill becomes the confirmed one.
 */
export async function createSeriesFromBill(
  ledgerId: number,
  bill: PickedBill,
  data: PickedSeriesData,
): Promise<number> {
  if (bill.series !== null) {
    throw new ConflictError(`Aquest moviment ja és a «${bill.series.label}»`);
  }
  const amount = money(data.amount).abs();
  const ids = bill.charges.map(({ id }) => id);

  return db.transaction(async (tx) => {
    const id = await createSeriesManual(
      ledgerId,
      {
        label: data.label,
        categoryId: bill.categoryId ?? data.categoryId,
        merchantId: bill.merchantId,
        cadence: data.cadence,
        expectedAmount: (money(bill.amount).isNegative() ? amount.negated() : amount).toFixed(
          2,
        ),
        nextExpectedDate: data.nextExpectedDate,
        charges: bill.charges,
      },
      tx,
    );
    // None of the others is confirmed, and a movement is of one series.
    await tx
      .delete(recurringOccurrences)
      .where(
        and(
          inArray(recurringOccurrences.transactionId, ids),
          ne(recurringOccurrences.seriesId, id),
        ),
      );
    await tx
      .insert(recurringOccurrences)
      .values(
        bill.charges.map((charge) => ({
          seriesId: id,
          transactionId: charge.id,
          occurredOn: charge.day,
          amount: charge.amount,
        })),
      )
      .onConflictDoNothing();
    return id;
  });
}
