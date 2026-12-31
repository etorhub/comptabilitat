/**
 * A recurrent that starts from a movement somebody picked.
 *
 * The movements of one merchant, category and direction are the same bill, as
 * the detector sees them, so they are offered once and linked together. The
 * movements themselves are never touched.
 *
 * One merchant can charge several things. The detector still follows them as a
 * single series, so what the search offers apart, by amount, only decides what
 * the form is filled with: the charges of the others are linked all the same.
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
import { amountToleranceFor, cadenceOf, createSeriesManual, signatureOf } from "./recurring.ts";
import {
  listTransactions,
  transactionInWorkspace,
  type TransactionsFilters,
  type TransactionView,
} from "./transactions.ts";

/** How many movements are read to find the bills in them. */
const READ = 300;
/** Fewer results than these are opened up by amount, and then charge by charge. */
const AT_LEAST = 3;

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
  /** Of the movement, signed. */
  amount: MoneyString;
  day: string;
  /** Every one it links, oldest first. The picked movement is one of them. */
  charges: Charge[];
  /** Some of those charges are of quite another amount. */
  mixed: boolean;
  cadence: Cadence;
  nextDate: string;
  /** The confirmed recurrent that already follows it. */
  series: { id: number; label: string } | null;
}

/** A result of the search: a bill, one of its amounts, or a single charge. */
export interface FoundBill extends PickedBill {
  /** How many charges the result stands for. */
  count: number;
}

const similar = (a: MoneyString, b: MoneyString) =>
  money(a)
    .minus(money(b))
    .abs()
    .lte(amountToleranceFor(money(a)));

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
  const alike = charges.filter(({ amount }) => similar(m.amount, amount)).map(({ day }) => day);
  const all = charges.map(({ day }) => day);
  // After a price rise there is only one alike, and the others tell the rhythm.
  const own = cadenceOf(alike);
  const cadence = own ?? cadenceOf(all) ?? "monthly";
  const last = (own === null ? all : alike).at(-1) ?? m.bookingDate;
  const today = todayLocal();
  let nextDate = addDays(last, CADENCE_DAYS[cadence]);
  while (nextDate < today) nextDate = addDays(nextDate, CADENCE_DAYS[cadence]);
  return {
    transactionId: m.id,
    label: m.merchantName ?? m.description,
    categoryId: m.categoryId,
    categoryName: m.categoryName,
    merchantId: m.merchantId,
    amount: m.amount,
    day: m.bookingDate,
    charges,
    mixed: alike.length < charges.length,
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

/** Movements of a similar amount together, the most repeated first. They come newest first. */
function byAmount(movements: TransactionView[]): TransactionView[][] {
  const groups: TransactionView[][] = [];
  for (const movement of movements) {
    const own = groups.find(([first]) => first && similar(first.amount, movement.amount));
    if (own) own.push(movement);
    else groups.push([movement]);
  }
  return groups.toSorted((a, b) => b.length - a.length);
}

/**
 * The bills among the movements of a search, most recent first, each one once.
 *
 * When that leaves too little to choose from, each bill shows its different
 * amounts, and if there are still few, its latest charges one by one. A bill
 * that is already a recurrent is not opened up: it only leads there.
 */
export async function searchBills(
  ledgerId: number,
  filters: Omit<TransactionsFilters, "limit" | "offset">,
  limit: number,
): Promise<FoundBill[]> {
  const { items } = await listTransactions(ledgerId, {
    ...filters,
    includeTransfers: false,
    limit: READ,
    offset: 0,
  });
  const groups = [...Map.groupBy(items.filter(canStart), billKey).values()];
  const bills = await Promise.all(
    groups.slice(0, limit).map(async (group) => {
      const bill = await billOf(ledgerId, group[0] as TransactionView);
      return { group, found: { ...bill, count: bill.charges.length } };
    }),
  );
  if (bills.length >= AT_LEAST) return bills.map(({ found }) => found);

  const firsts: { movement: TransactionView; count: number }[] = [];
  const others: typeof firsts = [];
  for (const { group, found } of bills) {
    const amounts = found.series === null ? byAmount(group) : [group];
    const [first, ...rest] = amounts.map((same) => ({
      movement: same[0] as TransactionView,
      count: same.length,
    }));
    if (first) firsts.push(first);
    others.push(...rest);
  }
  const chosen = [...firsts, ...others].slice(0, limit);
  const shown = new Set(chosen.map(({ movement }) => movement.id));
  const single = bills
    .filter(({ found }) => found.series === null)
    .flatMap(({ group }) => group)
    .filter(({ id }) => !shown.has(id))
    .toSorted((a, b) => b.bookingDate.localeCompare(a.bookingDate))
    .slice(0, Math.max(0, AT_LEAST - chosen.length))
    .map((movement) => ({ movement, count: 1 }));

  return Promise.all(
    [...chosen, ...single].map(async ({ movement, count }) => ({
      ...(await billOf(ledgerId, movement)),
      count,
    })),
  );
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
