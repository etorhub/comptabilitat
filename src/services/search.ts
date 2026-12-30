/**
 * What Cerca finds in one espai: names, and the movements of a query.
 *
 * Movements come from `listTransactions()` with the filters of Moviments, so
 * the count and the total are the ones that page shows, and a masked movement
 * is not found by what it hides. Names are matched here, in memory: an espai
 * has some hundreds of them.
 */

import { and, asc, count, eq, gte, inArray, isNull, or, sql, sum } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  accounts,
  alerts,
  categories,
  merchants,
  transactions,
  type AlertStatus,
} from "../db/schema/index.ts";
import type { MoneyString } from "../lib/money.ts";
import { lastBalance } from "./balances.ts";
import { listCategories } from "./categories.ts";
import { listSeries } from "./recurring-list.ts";
import { fold, type Vocabulary } from "./search-query.ts";
import { listTags, workspaceTags } from "./tags.ts";
import { cardsAvailable } from "./transactions.ts";

/** Every name the query can use in this espai. */
export async function searchVocabulary(ledgerId: number): Promise<Vocabulary> {
  const [allCategories, tags, cards, ownAccounts] = await Promise.all([
    listCategories(ledgerId),
    workspaceTags(ledgerId),
    cardsAvailable(ledgerId, null),
    db
      .select({ id: accounts.id, name: accounts.name })
      .from(accounts)
      .where(eq(accounts.ledgerId, ledgerId))
      .orderBy(asc(accounts.name)),
  ]);
  return {
    categories: allCategories
      .toSorted((a, b) => Number(a.parentId !== null) - Number(b.parentId !== null))
      .map(({ id, name }) => ({ id, name })),
    tags,
    cards,
    accounts: ownAccounts,
  };
}

/** Exact, then starts with, then contains. Null when it is none of them. */
export function nameRank(name: string, text: string): number | null {
  const [own, wanted] = [fold(name), fold(text).trim()];
  if (wanted === "" || !own.includes(wanted)) return null;
  if (own === wanted) return 0;
  return own.startsWith(wanted) ? 1 : 2;
}

export function byName<T>(items: T[], text: string, namesOf: (item: T) => string[]): T[] {
  return items
    .flatMap((item) => {
      const ranks = namesOf(item)
        .map((name) => nameRank(name, text))
        .filter((rank) => rank !== null);
      return ranks.length === 0 ? [] : [{ item, rank: Math.min(...ranks) }];
    })
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}

interface Counted {
  count: number;
  total: MoneyString;
}

const NOTHING: Counted = { count: 0, total: "0.00" };

export interface NamesFound {
  merchants: ({ id: number; name: string; category: string | null } & Counted)[];
  categories: ({ id: number; name: string; parent: string | null } & Counted)[];
  tags: ({ name: string } & Counted)[];
  series: { id: number; name: string; next: string | null; amount: MoneyString }[];
  alerts: { id: number; title: string; status: AlertStatus; at: Date }[];
  accounts: { id: number; name: string; balance: MoneyString | null }[];
  cards: string[];
}

export async function searchNames(
  ledgerId: number,
  text: string,
  options: { limit: number; today: string; withAlerts: boolean },
): Promise<NamesFound> {
  const { limit, today, withAlerts } = options;
  const [found, foundCategories, tags, series, foundAlerts, ownAccounts, cards] =
    await Promise.all([
      merchantsNamed(ledgerId, text, limit, `${today.slice(0, 4)}-01-01`),
      categoriesNamed(ledgerId, text, limit, `${today.slice(0, 7)}-01`),
      listTags(ledgerId),
      listSeries(ledgerId, { statuses: ["active"] }),
      withAlerts ? alertsNamed(ledgerId, text, limit) : [],
      db
        .select({ id: accounts.id, name: accounts.name, iban: accounts.iban })
        .from(accounts)
        .where(eq(accounts.ledgerId, ledgerId))
        .orderBy(asc(accounts.name)),
      cardsAvailable(ledgerId, null),
    ]);

  const digits = /^[·*•]?(\d{4})$/.exec(text.trim())?.[1];
  const namedAccounts = byName(ownAccounts, text, ({ name }) => [name]);
  const matched =
    digits === undefined
      ? namedAccounts
      : ownAccounts.filter(({ iban }) => iban.endsWith(digits));

  return {
    merchants: found,
    categories: foundCategories,
    tags: byName(tags, text.replace(/^#/, ""), ({ name }) => [name])
      .slice(0, limit)
      .map(({ name, transactionCount, net }) => ({
        name,
        count: transactionCount,
        total: net,
      })),
    series: byName(series, text, ({ label }) => [label])
      .slice(0, limit)
      .map((row) => ({
        id: row.id,
        name: row.label,
        next: row.nextExpectedDate,
        amount: row.expectedAmount,
      })),
    alerts: foundAlerts,
    accounts: await Promise.all(
      matched.slice(0, limit).map(async ({ id, name }) => ({
        id,
        name,
        balance: (await lastBalance(id))?.amount ?? null,
      })),
    ),
    cards: digits === undefined ? [] : cards.filter((card) => card === digits),
  };
}

/** A merchant that only masked movements name does not exist here. */
async function merchantsNamed(ledgerId: number, text: string, limit: number, since: string) {
  const visible = and(
    eq(transactions.ledgerId, ledgerId),
    or(isNull(transactions.displayDescription), eq(transactions.displayDescription, "")),
  );
  const all = await db
    .selectDistinct({
      id: merchants.id,
      name: merchants.displayName,
      bankName: merchants.normalizedName,
      category: categories.name,
    })
    .from(merchants)
    .innerJoin(transactions, eq(transactions.merchantId, merchants.id))
    .leftJoin(categories, eq(categories.id, merchants.defaultCategoryId))
    .where(and(eq(merchants.ledgerId, ledgerId), visible))
    .orderBy(asc(merchants.displayName));

  const chosen = byName(all, text, ({ name, bankName }) => [name, bankName]).slice(0, limit);
  if (chosen.length === 0) return [];
  const sums = await db
    .select({
      id: transactions.merchantId,
      count: count(),
      total: sum(transactions.amount),
    })
    .from(transactions)
    .where(
      and(
        visible,
        isNull(transactions.transferGroupId),
        gte(transactions.bookingDate, since),
        inArray(
          transactions.merchantId,
          chosen.map(({ id }) => id),
        ),
      ),
    )
    .groupBy(transactions.merchantId);

  return chosen.map(({ id, name, category }) => {
    const own = sums.find((row) => row.id === id);
    return { id, name, category, count: own?.count ?? 0, total: own?.total ?? "0.00" };
  });
}

/** Movements and total of this month, the period Moviments opens a category with. */
async function categoriesNamed(ledgerId: number, text: string, limit: number, since: string) {
  const all = await listCategories(ledgerId);
  const nameOf = (id: number | null) => all.find((row) => row.id === id)?.name ?? null;
  const chosen = byName(all, text, ({ name }) => [name]).slice(0, limit);
  if (chosen.length === 0) return [];

  // A parent adds up its children, as the filter does.
  const owner = sql<number>`coalesce(${categories.parentId}, ${categories.id})`;
  const perCategory = await db
    .select({
      id: categories.id,
      parentId: categories.parentId,
      count: count(),
      total: sql<string>`sum(${transactions.amount})`,
      parentCount: sql<number>`(sum(count(*)) over (partition by ${owner}))::int`,
      parentTotal: sql<string>`sum(sum(${transactions.amount})) over (partition by ${owner})`,
    })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        eq(transactions.ledgerId, ledgerId),
        isNull(transactions.transferGroupId),
        gte(transactions.bookingDate, since),
      ),
    )
    .groupBy(categories.id, categories.parentId);

  return chosen.map(({ id, name, parentId }) => {
    const base = { id, name, parent: nameOf(parentId) };
    if (parentId === null) {
      const any = perCategory.find((row) => (row.parentId ?? row.id) === id);
      return any
        ? { ...base, count: any.parentCount, total: any.parentTotal }
        : { ...base, ...NOTHING };
    }
    const own = perCategory.find((row) => row.id === id);
    return own ? { ...base, count: own.count, total: own.total } : { ...base, ...NOTHING };
  });
}

/** Those that still wait for an answer, which are the ones Avisos opens on. */
async function alertsNamed(ledgerId: number, text: string, limit: number) {
  const rows = await db
    .select({
      id: alerts.id,
      title: alerts.title,
      status: alerts.status,
      at: alerts.createdAt,
    })
    .from(alerts)
    .where(and(eq(alerts.ledgerId, ledgerId), inArray(alerts.status, ["new", "read"])))
    .orderBy(asc(alerts.createdAt));
  return byName(rows, text, ({ title }) => [title]).slice(0, limit);
}
