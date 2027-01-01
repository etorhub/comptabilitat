/**
 * A recurrent that starts from a movement somebody picked.
 *
 * The movements of one merchant, category and direction are the same bill, as
 * the detector sees them, so they are offered once and linked together. The
 * movements themselves are never touched.
 *
 * One merchant can charge several things. The person chooses whether the
 * recurrent follows all of them or only those of a similar amount, and a second
 * one of the same merchant is always by amount (`recurring-amount.ts`).
 *
 * A masked movement only goes with others that carry the same alias: put next
 * to the visible ones of its merchant, the count would tell what it hides.
 */

import { and, asc, eq, exists, inArray, isNull, ne, or, sql } from "drizzle-orm";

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
import { claim, groupOf, isByAmount, sameBill, type Charged } from "./recurring-amount.ts";
import {
  cadenceOf,
  chargesOfSeries,
  createSeriesManual,
  followByAmount,
  signatureOf,
} from "./recurring.ts";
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

/** Every charge of the merchant, or only those of a similar amount. */
export type Follow = "tots" | "import";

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
  /** What it links in each case, oldest first. The picked movement is in both. */
  charges: Record<Follow, Charged[]>;
  /** The one that suits it, and whether there is anything to choose. */
  follow: Follow;
  canChoose: boolean;
  cadence: Cadence;
  nextDate: string;
  /** The confirmed recurrent that already follows it. */
  series: { id: number; label: string } | null;
  /** One that follows the whole merchant, and will keep only its own amount. */
  narrows: { label: string; amount: MoneyString } | null;
}

/** A result of the search: a bill, one of its amounts, or a single charge. */
export interface FoundBill extends PickedBill {
  /** How many charges the result stands for. */
  count: number;
}

function billKey(m: TransactionView): string {
  const direction = money(m.amount).isNegative() ? "out" : "in";
  const who = m.merchantId === null ? `x${m.id}` : `m${m.merchantId}`;
  return [m.categoryId ?? "-", who, direction, m.isMasked ? m.description : ""].join("|");
}

/** The movements of the same merchant, category and direction, oldest first. */
async function chargesLike(ledgerId: number, m: TransactionView): Promise<Charged[]> {
  const alias = sql`coalesce(${transactions.displayDescription}, '')`;
  return db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amount: transactions.amount,
    })
    .from(transactions)
    .where(
      and(
        countableTransactions({ workspaces: ledgerId }),
        m.merchantId === null
          ? isNull(transactions.merchantId)
          : eq(transactions.merchantId, m.merchantId),
        m.categoryId === null
          ? isNull(transactions.categoryId)
          : eq(transactions.categoryId, m.categoryId),
        money(m.amount).isNegative()
          ? sql`${transactions.amount} < 0`
          : sql`${transactions.amount} > 0`,
        eq(alias, m.isMasked ? m.description : ""),
      ),
    )
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));
}

const inGroup = (group: string) =>
  sql`split_part(${recurringSeries.signature}, '|#', 1) = ${group}`;

/** The confirmed recurrents of the same merchant, or that have any of these charges. */
async function confirmedSeries(ledgerId: number, group: string | null, charges: Charged[]) {
  const linked = exists(
    db
      .select({ id: recurringOccurrences.id })
      .from(recurringOccurrences)
      .where(
        and(
          eq(recurringOccurrences.seriesId, recurringSeries.id),
          inArray(
            recurringOccurrences.transactionId,
            charges.map(({ id }) => id),
          ),
        ),
      ),
  );
  return db
    .select({
      id: recurringSeries.id,
      label: recurringSeries.label,
      signature: recurringSeries.signature,
      expected: recurringSeries.expectedAmount,
    })
    .from(recurringSeries)
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        eq(recurringSeries.status, "active"),
        group === null ? linked : or(linked, inGroup(group)),
      ),
    )
    .orderBy(asc(recurringSeries.id));
}

const days = (charges: Charged[]) => charges.map(({ bookingDate }) => bookingDate);

async function billOf(ledgerId: number, m: TransactionView): Promise<PickedBill> {
  const group =
    m.categoryId === null ? null : signatureOf(m.categoryId, m.merchantId, m.amount);
  const items = await chargesLike(ledgerId, m);
  const confirmed = await confirmedSeries(ledgerId, group, items);
  const own = await chargesOfSeries(confirmed.map(({ id }) => id));
  const claimants = confirmed.map(({ id, signature, expected }) => ({
    key: id,
    expected,
    // One that follows the whole merchant keeps only what looks like its amount.
    charges: signature === group ? [] : (own.get(id) ?? []),
  }));

  const now = claim(items, claimants);
  const holder = confirmed.find(({ id }) => now.taken.get(id)?.some((c) => c.id === m.id));
  const picked = { id: m.id, bookingDate: m.bookingDate, amount: m.amount };
  const alike =
    claim(items, [...claimants, { key: 0, expected: m.amount, charges: [picked] }]).taken.get(
      0,
    ) ?? [];
  const family = confirmed.filter(({ signature }) => groupOf(signature) === group);
  const whole = family.find(({ signature }) => !isByAmount(signature));
  const canFollowAll = m.merchantId !== null && family.length === 0;
  const all = canFollowAll ? now.rest : alike;
  const canChoose = canFollowAll && alike.length < all.length;

  const ownRhythm = cadenceOf(days(alike));
  const rhythm = cadenceOf(days(all));
  // After a price rise there is only one alike, and the others tell the rhythm.
  const cadence = ownRhythm ?? rhythm ?? "monthly";
  const last = (ownRhythm === null ? all : alike).at(-1)?.bookingDate ?? m.bookingDate;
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
    charges: { tots: all, import: alike },
    follow: !canFollowAll || (canChoose && rhythm === null) ? "import" : "tots",
    canChoose,
    cadence,
    nextDate,
    series: holder ? { id: holder.id, label: holder.label } : null,
    narrows:
      whole && (now.taken.get(whole.id)?.length ?? 0) > 0
        ? { label: whole.label, amount: whole.expected }
        : null,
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
    const own = groups.find(([first]) => first && sameBill(movement.amount, first.amount));
    if (own) own.push(movement);
    else groups.push([movement]);
  }
  return groups.toSorted((a, b) => b.length - a.length);
}

/**
 * The bills among the movements of a search, most recent first, each one once.
 *
 * When that leaves too little to choose from, each bill shows its different
 * amounts, and if there are still few, its latest charges one by one. What is
 * already a recurrent is there once, and only leads to it.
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
      const m = group[0] as TransactionView;
      const bill = await billOf(ledgerId, m);
      return {
        group,
        found: { ...bill, count: m.merchantId === null ? 1 : bill.charges[bill.follow].length },
      };
    }),
  );
  if (bills.length >= AT_LEAST) return bills.map(({ found }) => found);

  const open = async (rows: { movement: TransactionView; count: number }[]) =>
    Promise.all(
      rows.map(async ({ movement, count }) => ({
        ...(await billOf(ledgerId, movement)),
        count,
      })),
    );
  const firsts: { movement: TransactionView; count: number }[] = [];
  const others: typeof firsts = [];
  for (const { group } of bills) {
    const [first, ...rest] = byAmount(group).map((same) => ({
      movement: same[0] as TransactionView,
      count: same.length,
    }));
    if (first) firsts.push(first);
    others.push(...rest);
  }
  const seen = new Set<number>();
  const chosen = (await open([...firsts, ...others].slice(0, limit))).filter(({ series }) => {
    if (series === null) return true;
    if (seen.has(series.id)) return false;
    seen.add(series.id);
    return true;
  });
  const missing = AT_LEAST - chosen.length;
  if (missing <= 0) return chosen;

  const shown = new Set(chosen.map(({ transactionId }) => transactionId));
  const singles = bills
    .flatMap(({ group }) => group)
    .filter(({ id }) => !shown.has(id))
    .toSorted((a, b) => b.bookingDate.localeCompare(a.bookingDate))
    .slice(0, limit)
    .map((movement) => ({ movement, count: 1 }));
  return [
    ...chosen,
    ...(await open(singles)).filter(({ series }) => series === null).slice(0, missing),
  ];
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
  /** Only asked when there is a choice. */
  follow?: Follow | undefined;
}

/**
 * The series that is not confirmed and this one answers: a proposal of the
 * whole merchant, or one of this amount that somebody had dismissed. A whole
 * merchant that was dismissed stays so, or its other charges would be proposed
 * again.
 */
async function answered(ledgerId: number, group: string, transactionId: number) {
  const waiting = await db
    .select({
      id: recurringSeries.id,
      signature: recurringSeries.signature,
      status: recurringSeries.status,
      hasIt: sql<boolean>`exists (
        select 1 from recurring_occurrences as aparicio
        where aparicio.series_id = ${recurringSeries.id}
          and aparicio.transaction_id = ${transactionId}
      )`,
    })
    .from(recurringSeries)
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        ne(recurringSeries.status, "active"),
        inGroup(group),
      ),
    );
  const same = waiting.find(({ signature, hasIt }) => isByAmount(signature) && hasIt);
  return (same ?? waiting.find(({ status }) => status === "suggested"))?.id ?? null;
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
  const signed = (money(bill.amount).isNegative() ? amount.negated() : amount).toFixed(2);
  const follow = bill.canChoose ? (data.follow ?? bill.follow) : bill.follow;
  const charges = bill.charges[follow];
  const ids = charges.map((charge) => charge.id);
  const categoryId = bill.categoryId ?? data.categoryId;
  const group = signatureOf(categoryId, bill.merchantId, signed);
  const instead =
    follow === "import" ? await answered(ledgerId, group, bill.transactionId) : null;

  const created = await db.transaction(async (tx) => {
    const id = await createSeriesManual(
      ledgerId,
      {
        label: data.label,
        categoryId,
        merchantId: bill.merchantId,
        cadence: data.cadence,
        expectedAmount: signed,
        nextExpectedDate: data.nextExpectedDate,
        charges: charges.map(({ bookingDate }) => ({ day: bookingDate })),
        ...(follow === "import"
          ? { byAmount: { own: `t${bill.transactionId}`, instead } }
          : {}),
      },
      tx,
    );
    // What it replaces may have had others, and a movement is of one series.
    if (follow === "import") {
      await tx.delete(recurringOccurrences).where(eq(recurringOccurrences.seriesId, id));
    }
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
        charges.map((charge) => ({
          seriesId: id,
          transactionId: charge.id,
          occurredOn: charge.bookingDate,
          amount: charge.amount,
        })),
      )
      .onConflictDoNothing();
    return id;
  });
  if (follow === "import") {
    const [whole] = await db
      .select()
      .from(recurringSeries)
      .where(
        and(
          eq(recurringSeries.ledgerId, ledgerId),
          eq(recurringSeries.signature, group),
          eq(recurringSeries.status, "active"),
        ),
      );
    // With nothing of its own amount it goes on with what the others leave.
    if (whole) await followByAmount(whole);
  }
  return created;
}
