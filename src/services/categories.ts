/**
 * Categories: tree, statistics and deletion.
 *
 * A translation of `backend/app/api/routes/categories.py`, with the logic
 * taken out of the route and put here.
 */

import { and, count, eq, isNotNull, isNull, sql, sum } from "drizzle-orm";

import { db, type Transactor } from "../db/client.ts";
import {
  categories,
  merchants,
  recurringSeries,
  rules,
  transactions,
  utilities,
  type Category,
  type CategoryKind,
} from "../db/schema/index.ts";
import { AppError, ConflictError, NotFoundError } from "../lib/http.ts";
import { money, toMoneyString, type MoneyString } from "../lib/money.ts";
import { PROTECTED_SLUGS, slugify } from "./slugs.ts";

/** A category with what is shown of it on screen. */
export interface CategoryView {
  id: number;
  parentId: number | null;
  slug: string;
  name: string;
  /** «Parent › Child», like the Python's `full_name`. */
  fullName: string;
  kind: CategoryKind;
  color: string;
  icon: string;
  isSystem: boolean;
  transactionCount: number;
  totalAmount: MoneyString;
  /** One of those that can never be deleted. */
  isProtected: boolean;
}

export interface NodeCategory extends CategoryView {
  children: CategoryView[];
}

/** The workspace's categories, in the order they should be shown. */
export async function listCategories(ledgerId: number): Promise<Category[]> {
  return db
    .select()
    .from(categories)
    .where(eq(categories.ledgerId, ledgerId))
    .orderBy(categories.kind, categories.position, categories.name);
}

/**
 * Transaction count and sum per category, with the children **rolled up into
 * the parent**, as `_rollup_stats` did.
 */
async function rollupStats(ledgerId: number): Promise<Map<number, [number, MoneyString]>> {
  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      n: count(transactions.id),
      total: sum(transactions.amount),
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.ledgerId, ledgerId),
        isNotNull(transactions.categoryId),
        // A paired transfer is not spending on this category, even when the
        // row kept a category someone had already chosen.
        isNull(transactions.transferGroupId),
      ),
    )
    .groupBy(transactions.categoryId);

  const ownOnes = new Map<number, [number, MoneyString]>();
  for (const row of rows) {
    if (row.categoryId === null) continue;
    ownOnes.set(row.categoryId, [row.n, row.total ?? "0.00"]);
  }
  return ownOnes;
}

function accumulate(
  all: Category[],
  ownOnes: Map<number, [number, MoneyString]>,
): Map<number, [number, MoneyString]> {
  const accumulated = new Map<number, [number, MoneyString]>();
  for (const category of all) {
    accumulated.set(category.id, ownOnes.get(category.id) ?? [0, "0.00"]);
  }
  for (const category of all) {
    if (category.parentId === null) continue;
    const parent = accumulated.get(category.parentId);
    const child = accumulated.get(category.id);
    if (!parent || !child) continue;
    accumulated.set(category.parentId, [
      parent[0] + child[0],
      toMoneyString(money(parent[1]).plus(money(child[1]))),
    ]);
  }
  return accumulated;
}

/** The whole tree, grouped by type, with statistics if they are asked for. */
export async function categoryTree(
  ledgerId: number,
  withStats = true,
): Promise<Record<CategoryKind, NodeCategory[]>> {
  const all = await listCategories(ledgerId);
  const stats = withStats
    ? accumulate(all, await rollupStats(ledgerId))
    : new Map<number, [number, MoneyString]>();

  const perId = new Map(all.map((c) => [c.id, c]));
  const view = (c: Category): CategoryView => {
    const [n, total] = stats.get(c.id) ?? [0, "0.00"];
    const parent = c.parentId === null ? undefined : perId.get(c.parentId);
    return {
      id: c.id,
      parentId: c.parentId,
      slug: c.slug,
      name: c.name,
      fullName: parent ? `${parent.name} › ${c.name}` : c.name,
      kind: c.kind,
      color: c.color,
      icon: c.icon,
      isSystem: c.isSystem,
      transactionCount: n,
      totalAmount: total,
      isProtected: PROTECTED_SLUGS.includes(c.slug),
    };
  };

  const tree: Record<CategoryKind, NodeCategory[]> = {
    expense: [],
    income: [],
    transfer: [],
  };
  for (const category of all) {
    if (category.parentId !== null) continue;
    tree[category.kind].push({
      ...view(category),
      children: all.filter((c) => c.parentId === category.id).map(view),
    });
  }
  return tree;
}

/** A category of this workspace, or 404. */
export async function categoryInWorkspace(id: number, ledgerId: number): Promise<Category> {
  const [category] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, id), eq(categories.ledgerId, ledgerId)))
    .limit(1);
  if (!category) throw new NotFoundError("Aquesta categoria no existeix");
  return category;
}

/** A slug unique within the workspace, adding `-2`, `-3`... if needed. */
async function freeSlug(ledgerId: number, base: string): Promise<string> {
  let candidate = base;
  let suffix = 2;
  for (;;) {
    const [clash] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.ledgerId, ledgerId), eq(categories.slug, candidate)))
      .limit(1);
    if (!clash) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}

export interface CreateCategory {
  name: string;
  kind: CategoryKind;
  parentId: number | null;
  color: string;
  icon: string;
}

export async function createCategory(
  ledgerId: number,
  data: CreateCategory,
): Promise<Category> {
  let parent: Category | null = null;
  if (data.parentId !== null) {
    parent = await categoryInWorkspace(data.parentId, ledgerId);
    // Two levels only: a category with a parent cannot have children.
    if (parent.parentId !== null) {
      throw new AppError("Només s'admeten dos nivells de categories", 422);
    }
  }

  const base = parent ? `${parent.slug}-${slugify(data.name)}` : slugify(data.name);
  const slug = await freeSlug(ledgerId, base);

  const [created] = await db
    .insert(categories)
    .values({
      ledgerId,
      slug,
      name: data.name,
      // A subcategory always inherits the parent's type.
      kind: parent ? parent.kind : data.kind,
      parentId: parent?.id ?? null,
      color: parent?.color ?? data.color,
      icon: data.icon,
      isSystem: false,
      position: 0,
    })
    .returning();

  if (!created) throw new AppError("No s'ha pogut crear la categoria", 500);
  return created;
}

export async function renameCategory(
  id: number,
  ledgerId: number,
  name: string,
): Promise<Category> {
  await categoryInWorkspace(id, ledgerId);
  const [updated] = await db
    .update(categories)
    .set({ name })
    .where(eq(categories.id, id))
    .returning();
  if (!updated) throw new NotFoundError("Aquesta categoria no existeix");
  return updated;
}

/** How many transactions there are in a category. */
export async function transactionsOf(categoryId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(transactions)
    .where(eq(transactions.categoryId, categoryId));
  return row?.n ?? 0;
}

async function hasChildren(id: number, ledgerId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(categories)
    .where(and(eq(categories.ledgerId, ledgerId), eq(categories.parentId, id)));
  return row?.n ?? 0;
}

/** The category, if it is one that can go. The movements are not looked at here. */
export async function deletableCategory(id: number, ledgerId: number): Promise<Category> {
  const category = await categoryInWorkspace(id, ledgerId);

  if (PROTECTED_SLUGS.includes(category.slug)) {
    throw new AppError("Aquesta categoria del sistema no es pot esborrar", 422);
  }

  if ((await hasChildren(id, ledgerId)) > 0) {
    throw new AppError("Primer cal esborrar o moure les subcategories", 422);
  }

  return category;
}

/**
 * Deletes a category.
 *
 * If it has transactions it is a **409** until the person says where they go.
 * No transaction is ever deleted, and none is left without a category: they
 * move to `destinationId` in the same transaction that deletes this one.
 *
 * What points at the category moves too. Otherwise the foreign keys would
 * delete its rules and its recurring series along with it.
 *
 * Returns how many transactions moved.
 */
export async function deleteCategory(
  id: number,
  ledgerId: number,
  destinationId: number | null = null,
): Promise<number> {
  const category = await deletableCategory(id, ledgerId);
  const destination =
    destinationId === null ? null : await categoryInWorkspace(destinationId, ledgerId);
  if (destination && (destination.id === id || destination.kind !== category.kind)) {
    throw new AppError("Els moviments no poden anar a aquesta categoria", 422);
  }

  return db.transaction(async (tx) => {
    // Locked, so that nothing is filed under it between the count and the delete.
    await tx
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.id, id))
      .for("update");

    if (destination === null) {
      const [row] = await tx
        .select({ n: count() })
        .from(transactions)
        .where(eq(transactions.categoryId, id));
      const used = row?.n ?? 0;
      if (used > 0) {
        throw new ConflictError(
          `Hi ha ${used} ${used === 1 ? "moviment" : "moviments"} en aquesta categoria`,
          "Tria on han d'anar abans d'esborrar-la.",
        );
      }
      await tx.delete(categories).where(eq(categories.id, id));
      return 0;
    }

    const moved = await tx
      .update(transactions)
      .set({ categoryId: destination.id })
      .where(eq(transactions.categoryId, id))
      .returning({ id: transactions.id });
    await tx
      .update(rules)
      .set({ setCategoryId: destination.id })
      .where(eq(rules.setCategoryId, id));
    await tx
      .update(merchants)
      .set({ defaultCategoryId: destination.id })
      .where(eq(merchants.defaultCategoryId, id));
    await moveSeries(tx, ledgerId, id, destination.id);
    await moveUtility(tx, id, destination.id);
    await tx.delete(categories).where(eq(categories.id, id));
    return moved.length;
  });
}

/**
 * A series is identified by a signature that starts with its category, so that
 * changes with it. When the destination already has that same series, this one
 * is left to go with the category: they are the same bill.
 */
async function moveSeries(tx: Transactor, ledgerId: number, from: number, to: number) {
  const signature = sql`${`c${to}|`} || substring(${recurringSeries.signature} from ${`c${from}|`.length + 1}::int)`;
  await tx
    .update(recurringSeries)
    .set({ categoryId: to, signature })
    .where(
      and(
        eq(recurringSeries.ledgerId, ledgerId),
        eq(recurringSeries.categoryId, from),
        sql`not exists (
          select 1 from recurring_series as twin
          where twin.ledger_id = ${ledgerId} and twin.signature = ${signature}
        )`,
      ),
    );
}

/** What is followed in Subministraments, unless the destination already is. */
async function moveUtility(tx: Transactor, from: number, to: number) {
  await tx
    .update(utilities)
    .set({ categoryId: to })
    .where(
      and(
        eq(utilities.categoryId, from),
        sql`not exists (select 1 from utilities as twin where twin.category_id = ${to})`,
      ),
    );
}

/**
 * The categories as options for a `<select>` with `<optgroup>`.
 *
 * This is what replaces the 372-line `SelectorCategoria`: two levels are
 * exactly what an `<optgroup>` knows how to do.
 */
export interface CategoryGroup {
  tag: string;
  options: { value: number; text: string }[];
}

export async function categoryOptions(
  ledgerId: number,
  exclude: readonly number[] = [],
  kind?: CategoryKind,
): Promise<CategoryGroup[]> {
  const all = (await listCategories(ledgerId)).filter(
    (category) => kind === undefined || category.kind === kind,
  );
  const out = new Set(exclude);
  const groups: CategoryGroup[] = [];

  for (const parent of all) {
    if (parent.parentId !== null || out.has(parent.id)) continue;
    const children = all.filter((c) => c.parentId === parent.id && !out.has(c.id));
    const options = [
      // The parent can be chosen too: some transactions belong to no child.
      { value: parent.id, text: parent.name },
      ...children.map((f) => ({ value: f.id, text: `  ${f.name}` })),
    ];
    groups.push({ tag: parent.name, options });
  }
  return groups;
}

/** The top-level categories of one kind, for a list without their children. */
export async function topCategories(
  ledgerId: number,
  kind: CategoryKind,
): Promise<{ value: number; text: string }[]> {
  return (await listCategories(ledgerId))
    .filter((category) => category.parentId === null && category.kind === kind)
    .map(({ id, name }) => ({ value: id, text: name }));
}

/** How many categories the workspace has. To know whether to seed the plan. */
export async function countCategories(ledgerId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(categories)
    .where(eq(categories.ledgerId, ledgerId));
  return row?.n ?? 0;
}
