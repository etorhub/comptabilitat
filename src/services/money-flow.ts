/**
 * Where the money of a period came from and where it went, and what each way
 * out is made of.
 *
 * It counts what Informes counts, plus the transfers with another espai: they
 * are neither income nor spending, but that money did come in or go out. The
 * name of the other espai is never part of it.
 */

import { eq } from "drizzle-orm";

import { db } from "../db/client.ts";
import { categories, type CategoryKind } from "../db/schema/index.ts";
import { Decimal, money, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { countableTransactions, type FilterOptions } from "./filters.ts";
import { transactionViewsWhere } from "./transactions.ts";

/** How many tags can have a way out of their own. Past that no colour tells them apart. */
export const MOST_TAGS = 3;

interface TopCategory {
  id: number;
  name: string;
  color: string;
  kind: CategoryKind;
}

export interface FlowMovement {
  /** Signed. */
  amount: MoneyString;
  /** What the screen calls it: the alias, when the bank's concept is hidden. */
  title: string;
  tags: string[];
  /** The other leg is in another espai. */
  isTransfer: boolean;
  /** Its top-level category. Null when nobody has filed it. */
  category: TopCategory | null;
  /** Its own category, when that one hangs from another. */
  subcategory: string | null;
}

export interface FlowConcept {
  name: string;
  /** What files it, when all of its movements agree. */
  filedIn: string | null;
  amount: MoneyString;
  movements: number;
}

export interface Outlet {
  /** What the address calls it. */
  key: string;
  kind: "category" | "tag" | "espai";
  /** Null for what has no category. */
  categoryId: number | null;
  name: string;
  color: string | null;
  amount: MoneyString;
  movements: number;
  /** Largest first. */
  concepts: FlowConcept[];
}

export interface MoneyFlow {
  /** Largest first, and what came from another espai at the end. */
  income: { name: string; amount: MoneyString }[];
  /** Categories, the chosen tags and another espai. */
  outlets: Outlet[];
  /** Tags with spending in the period, largest first, chosen or not. */
  tags: { name: string; amount: MoneyString; isChosen: boolean }[];
  /** What came in less what went out. */
  left: MoneyString;
  /** What came from other espais less what went to them. */
  betweenEspais: MoneyString;
}

export const UNFILED = "Sense classificar";
export const OTHER_ESPAI = "Un altre espai";
export const tagKey = (name: string) => `etiqueta:${fold(name)}`;

const fold = (text: string) => text.toLocaleLowerCase("ca");
const total = (movements: FlowMovement[]) =>
  movements.reduce((all, { amount }) => all.plus(money(amount).abs()), ZERO);
const byAmount = (a: { amount: MoneyString }, b: { amount: MoneyString }) =>
  money(b.amount).comparedTo(money(a.amount));
const carries = (movement: FlowMovement, tag: string) =>
  movement.tags.some((own) => fold(own) === fold(tag));

/** Movements that read the same are one concept. */
export function conceptsOf(
  movements: FlowMovement[],
  filedIn: (movement: FlowMovement) => string | null,
): FlowConcept[] {
  return [...Map.groupBy(movements, ({ title }) => fold(title)).values()]
    .map((own) => {
      const places = new Set(own.map(filedIn));
      return {
        name: own[0]?.title ?? "",
        filedIn: places.size === 1 ? ([...places][0] ?? null) : null,
        amount: toMoneyString(total(own)),
        movements: own.length,
      };
    })
    .toSorted(byAmount);
}

function outlet(
  known: Pick<Outlet, "key" | "kind" | "name"> & Partial<Outlet>,
  movements: FlowMovement[],
  filedIn: (movement: FlowMovement) => string | null,
): Outlet {
  return {
    categoryId: null,
    color: null,
    ...known,
    amount: toMoneyString(total(movements)),
    movements: movements.length,
    concepts: conceptsOf(movements, filedIn),
  };
}

/** One way out for each top-level category, largest first. */
export function categoryOutlets(movements: FlowMovement[]): Outlet[] {
  return [...Map.groupBy(movements, ({ category }) => category?.id ?? 0)]
    .map(([id, own]) => {
      const category = own[0]?.category;
      return outlet(
        {
          key: String(id),
          kind: "category",
          categoryId: category?.id ?? null,
          name: category?.name ?? UNFILED,
          color: category?.color ?? null,
        },
        own,
        ({ subcategory }) => subcategory,
      );
    })
    .toSorted(byAmount);
}

/** A refund has a spending category, and would read as if that category paid. */
function incomeName({ category }: FlowMovement): string {
  if (category === null) return UNFILED;
  return category.kind === "income" ? category.name : "Devolucions i abonaments";
}

/**
 * A chosen tag takes its movements out of their categories, so every euro is
 * in one way out only. A movement with two of them goes with the first chosen.
 */
export function summariseFlow(movements: FlowMovement[], chosen: string[]): MoneyFlow {
  const [incoming, outgoing] = [1, -1].map((sign) =>
    movements.filter(({ amount }) => money(amount).times(sign).gt(0)),
  ) as [FlowMovement[], FlowMovement[]];
  const spending = outgoing.filter(({ isTransfer }) => !isTransfer);
  const sent = outgoing.filter(({ isTransfer }) => isTransfer);
  const received = incoming.filter(({ isTransfer }) => isTransfer);
  const earned = incoming.filter(({ isTransfer }) => !isTransfer);

  const names = new Map<string, string>();
  for (const name of spending.flatMap(({ tags }) => tags)) {
    if (!names.has(fold(name))) names.set(fold(name), name);
  }
  const picked = [...new Set(chosen.map(fold))]
    .filter((key) => names.has(key))
    .slice(0, MOST_TAGS);
  const own = (movement: FlowMovement) => picked.find((tag) => carries(movement, tag));

  const income = [...Map.groupBy(earned, incomeName)]
    .map(([name, rows]) => ({ name, amount: toMoneyString(total(rows)) }))
    .toSorted(byAmount);
  if (received.length > 0) {
    income.push({ name: OTHER_ESPAI, amount: toMoneyString(total(received)) });
  }

  return {
    income,
    outlets: [
      ...categoryOutlets(spending.filter((movement) => own(movement) === undefined)),
      ...picked.map((tag) =>
        outlet(
          { key: tagKey(tag), kind: "tag", name: names.get(tag) ?? tag },
          spending.filter((movement) => own(movement) === tag),
          ({ category }) => category?.name ?? UNFILED,
        ),
      ),
      ...(sent.length > 0
        ? [outlet({ key: "espai", kind: "espai", name: OTHER_ESPAI }, sent, () => null)]
        : []),
    ].filter(({ movements: count }) => count > 0),
    tags: [...names]
      .map(([key, name]) => ({
        name,
        amount: toMoneyString(total(spending.filter((movement) => carries(movement, key)))),
        isChosen: picked.includes(key),
      }))
      .toSorted(byAmount),
    left: toMoneyString(total(incoming).minus(total(outgoing))),
    betweenEspais: toMoneyString(total(received).minus(total(sent))),
  };
}

/** The movements that count, each with its top-level category. */
export async function flowMovements(
  ledgerId: number,
  range: [string, string],
  options: Pick<FilterOptions, "crossWorkspace" | "onlyExpenses"> = {},
): Promise<FlowMovement[]> {
  const [views, tree] = await Promise.all([
    // No cut: what is drawn is the sum of this list.
    transactionViewsWhere(
      countableTransactions({
        workspaces: ledgerId,
        des: range[0],
        to: range[1],
        ...options,
      }),
      "date",
      Number.MAX_SAFE_INTEGER,
    ),
    db
      .select({
        id: categories.id,
        parentId: categories.parentId,
        name: categories.name,
        color: categories.color,
        kind: categories.kind,
      })
      .from(categories)
      .where(eq(categories.ledgerId, ledgerId)),
  ]);

  const byId = new Map(tree.map((category) => [category.id, category]));
  // A movement in two recurrents comes back twice.
  const once = new Map(views.map((view) => [view.id, view])).values();
  // What is covered went nowhere, and what covers it came from nowhere.
  const counting = [...once].filter((view) => !money(view.counted).isZero());
  return counting.map((view) => {
    const leaf = byId.get(view.categoryId ?? 0);
    const parent = byId.get(leaf?.parentId ?? 0);
    return {
      amount: view.counted,
      title: view.title,
      tags: view.tags,
      isTransfer: view.transferGroupId !== null,
      category: parent ?? leaf ?? null,
      subcategory: parent ? (leaf?.name ?? null) : null,
    };
  });
}

export async function moneyFlow(
  ledgerId: number,
  range: [string, string],
  chosen: string[],
): Promise<MoneyFlow> {
  return summariseFlow(await flowMovements(ledgerId, range, { crossWorkspace: true }), chosen);
}

/** The same ways out as the mean of some months, and not as their sum. */
export function perMonthOf(outlets: Outlet[], months: number): Outlet[] {
  const mean = (amount: MoneyString) =>
    toMoneyString(months === 0 ? ZERO : new Decimal(amount).dividedBy(months));
  return outlets.map((one) => ({
    ...one,
    amount: mean(one.amount),
    concepts: one.concepts.map((concept) => ({ ...concept, amount: mean(concept.amount) })),
  }));
}
