/**
 * Links between an unexpected expense and what pays for it.
 *
 * Only a person makes one and only a person takes it away. It changes no
 * category and no amount: `countedAmount` is what reads the links when income
 * and spending are added up.
 *
 * A confirmed recurring income cannot be chosen. Coverage and the forecast
 * already count it every month, and it would pay for two things at once.
 */

import { and, asc, eq, inArray, ne, notExists, or, sql, type SQL } from "drizzle-orm";

import { db, type Transactor } from "../db/client.ts";
import {
  expenseCovers,
  recurringOccurrences,
  recurringSeries,
  transactions,
} from "../db/schema/index.ts";
import { AppError, NotFoundError } from "../lib/http.ts";
import { Decimal, money, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { countableTransactions } from "./filters.ts";
import { transactionViewsWhere, type TransactionView } from "./transactions.ts";

/** The nearest ones in time. The list is a menu, not a search. */
const MAX_OPTIONS = 50;

export interface CoverLine {
  id: number;
  /** The movement at the other end. */
  movement: TransactionView;
  amount: MoneyString;
}

export interface CoverOption {
  movement: TransactionView;
  /** What it has not given to another expense yet. */
  left: MoneyString;
}

export interface Covers {
  /** Of an expense: what covers it. */
  coveredBy: CoverLine[];
  /** Of an income: what it covers. */
  covers: CoverLine[];
  /** Of an expense: what nothing covers yet. */
  left: MoneyString;
  options: CoverOption[];
}

const NO_COVERS: Covers = { coveredBy: [], covers: [], left: "0.00", options: [] };

const inConfirmedSeries = db
  .select({ one: sql`1` })
  .from(recurringOccurrences)
  .innerJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
  .where(
    and(
      eq(recurringOccurrences.transactionId, transactions.id),
      eq(recurringSeries.status, "active"),
    ),
  );

/** Income, or a transfer from another workspace, that is free to cover something. */
function canCover(ledgerId: number): SQL | undefined {
  return and(
    countableTransactions({ workspaces: ledgerId, crossWorkspace: true }),
    sql`${transactions.amount} > 0`,
    notExists(inConfirmedSeries),
  );
}

const canBeCovered = (ledgerId: number) =>
  countableTransactions({ workspaces: ledgerId, onlyExpenses: true });

/** What an income has given already, whether or not the link counts right now. */
const given = sql<string>`coalesce((
  select sum(lligam.amount) from expense_covers as lligam
  where lligam.income_id = transactions.id
), 0)`;

const addUp = (lines: { amount: MoneyString }[]) =>
  lines.reduce((acc, line) => acc.plus(money(line.amount)), ZERO);

async function optionsFor(
  ledgerId: number,
  expense: TransactionView,
  linked: number[],
): Promise<CoverOption[]> {
  const rows = await db
    .select({ id: transactions.id, left: sql<string>`${transactions.amount} - ${given}` })
    .from(transactions)
    .where(and(canCover(ledgerId), sql`${transactions.amount} > ${given}`))
    .orderBy(
      sql`abs(${transactions.bookingDate} - ${expense.bookingDate}::date)`,
      asc(transactions.id),
    )
    .limit(MAX_OPTIONS + linked.length);
  const free = rows.filter((row) => !linked.includes(row.id)).slice(0, MAX_OPTIONS);
  const views = await viewsById(
    ledgerId,
    free.map((row) => row.id),
  );
  return free.flatMap(({ id, left }) => {
    const movement = views.get(id);
    return movement ? [{ movement, left: toMoneyString(left) }] : [];
  });
}

async function viewsById(
  ledgerId: number,
  ids: number[],
): Promise<Map<number, TransactionView>> {
  if (ids.length === 0) return new Map();
  const views = await transactionViewsWhere(
    and(eq(transactions.ledgerId, ledgerId), inArray(transactions.id, ids)),
    "date",
    ids.length,
  );
  return new Map(views.map((view) => [view.id, view]));
}

/** What the panel of a movement says. Only an editor is offered anything to choose. */
export async function coversOf(
  ledgerId: number,
  movement: TransactionView,
  canEdit: boolean,
): Promise<Covers> {
  const isExpense = money(movement.amount).isNegative();
  const [own, other] = isExpense
    ? [expenseCovers.expenseId, expenseCovers.incomeId]
    : [expenseCovers.incomeId, expenseCovers.expenseId];
  const rows = await db
    .select({ id: expenseCovers.id, amount: expenseCovers.amount, other })
    .from(expenseCovers)
    .where(eq(own, movement.id))
    .orderBy(asc(expenseCovers.id));
  const views = await viewsById(
    ledgerId,
    rows.map((row) => row.other),
  );
  const lines = rows.flatMap((row): CoverLine[] => {
    const view = views.get(row.other);
    return view ? [{ id: row.id, amount: row.amount, movement: view }] : [];
  });
  if (!isExpense) return { ...NO_COVERS, covers: lines };

  const left = Decimal.max(money(movement.amount).abs().minus(addUp(rows)), ZERO);
  const open =
    canEdit &&
    !left.isZero() &&
    movement.status === "booked" &&
    !movement.isExcluded &&
    movement.transferGroupId === null;
  return {
    ...NO_COVERS,
    coveredBy: lines,
    left: toMoneyString(left),
    options: open
      ? await optionsFor(
          ledgerId,
          movement,
          rows.map((row) => row.other),
        )
      : [],
  };
}

/**
 * Links an income to an expense. Without an amount, as much as both allow.
 *
 * The two rows are locked, always in the same order: two people covering with
 * the same income at once could otherwise give out more than it has.
 */
export async function addCover(
  ledgerId: number,
  expenseId: number,
  incomeId: number,
  asked: MoneyString | null,
): Promise<MoneyString> {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.ledgerId, ledgerId),
          inArray(transactions.id, [expenseId, incomeId]),
        ),
      )
      .orderBy(asc(transactions.id))
      .for("update");

    const one = async (id: number, where: SQL | undefined) => {
      const [row] = await tx
        .select({ amount: transactions.amount })
        .from(transactions)
        .where(and(eq(transactions.id, id), where));
      return row;
    };
    const expense = await one(expenseId, canBeCovered(ledgerId));
    if (!expense) throw new AppError("Aquest moviment no es pot cobrir", 422);
    const income = await one(incomeId, canCover(ledgerId));
    if (!income) throw new AppError("Aquest ingrés no es pot fer servir per cobrir", 422);

    const links = await tx
      .select()
      .from(expenseCovers)
      .where(or(eq(expenseCovers.expenseId, expenseId), eq(expenseCovers.incomeId, incomeId)));
    if (links.some((row) => row.expenseId === expenseId && row.incomeId === incomeId)) {
      throw new AppError("Aquest ingrés ja cobreix la despesa", 422);
    }
    const expenseLeft = money(expense.amount)
      .abs()
      .minus(addUp(links.filter((row) => row.expenseId === expenseId)));
    const incomeLeft = money(income.amount).minus(
      addUp(links.filter((row) => row.incomeId === incomeId)),
    );
    const most = Decimal.min(expenseLeft, incomeLeft);
    if (!most.greaterThan(0)) throw new AppError("No queda res per cobrir", 422);
    const amount = asked === null ? most : money(asked);
    if (amount.greaterThan(most)) {
      throw new AppError(
        incomeLeft.lessThan(expenseLeft)
          ? "L'ingrés no arriba a aquest import"
          : "És més del que queda per cobrir",
        422,
      );
    }

    await tx
      .insert(expenseCovers)
      .values({ expenseId, incomeId, amount: toMoneyString(amount) });
    return toMoneyString(amount);
  });
}

/** The expense must already be known to belong to the workspace. */
export async function removeCover(expenseId: number, coverId: number): Promise<void> {
  const gone = await db
    .delete(expenseCovers)
    .where(and(eq(expenseCovers.id, coverId), eq(expenseCovers.expenseId, expenseId)))
    .returning({ id: expenseCovers.id });
  if (gone.length === 0) throw new NotFoundError("Aquest lligam no existeix");
}

/** Before an account moves: the links with movements of other accounts go. */
export async function dropCoversAcross(tx: Transactor, accountId: number): Promise<void> {
  const inside = (column: typeof expenseCovers.expenseId | typeof expenseCovers.incomeId) =>
    sql`exists (
      select 1 from transactions as mogut
      where mogut.id = ${column} and mogut.account_id = ${accountId}
    )`;
  await tx
    .delete(expenseCovers)
    .where(sql`${inside(expenseCovers.expenseId)} <> ${inside(expenseCovers.incomeId)}`);
}

/** A movement is about to be joined into its other copy, which takes its links. */
export async function moveCovers(tx: Transactor, from: number, into: number): Promise<void> {
  for (const [own, other, set] of [
    [expenseCovers.expenseId, expenseCovers.incomeId, { expenseId: into }],
    [expenseCovers.incomeId, expenseCovers.expenseId, { incomeId: into }],
  ] as const) {
    const taken = (await tx.select({ other }).from(expenseCovers).where(eq(own, into))).map(
      (row) => row.other,
    );
    await tx
      .update(expenseCovers)
      .set(set)
      .where(and(eq(own, from), ...taken.map((id) => ne(other, id))));
  }
}
