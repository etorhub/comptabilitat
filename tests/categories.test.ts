/**
 * Categories: the two-level plan and deletion.
 *
 * A translation of `backend/tests/test_categories.py`. The important case is
 * the 409: deleting a category that has transactions must never lose them.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringSeries,
  rules,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { AppError, ConflictError } from "../src/lib/http.ts";
import {
  categoryInWorkspace,
  createCategory,
  deleteCategory,
  categoryOptions,
} from "../src/services/categories.ts";
import { seedCategories } from "../src/services/seed.ts";
import { SLUG_UNCATEGORIZED } from "../src/services/slugs.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { requestAs, signIn, type Session } from "./helpers.ts";

let ledgerId = 0;
let otherLedgerId = 0;
let accountId = 0;

async function categoryBySlug(slug: string, ledger = ledgerId) {
  const [c] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.ledgerId, ledger), eq(categories.slug, slug)))
    .limit(1);
  if (!c) throw new Error(`no hi ha la categoria ${slug}`);
  return c;
}

beforeAll(async () => {
  await db.delete(transactions);
  await db.delete(rules);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  const workspaces = await db
    .insert(ledgers)
    .values(
      ["personal", "calella"].map((code, i) => ({
        code,
        name: code,
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position: i,
        isActive: true,
        alertRecipients: [],
      })),
    )
    .returning();

  ledgerId = workspaces.find((e) => e.code === "personal")?.id ?? 0;
  otherLedgerId = workspaces.find((e) => e.code === "calella")?.id ?? 0;
  await seedCategories(ledgerId);
  await seedCategories(otherLedgerId);

  const [user] = await db
    .insert(users)
    .values({
      email: "pau@exemple.cat",
      fullName: "Pau",
      passwordHash: await hashPassword("provaprovaprova"),
      isAdmin: false,
      isActive: true,
    })
    .returning();
  await db
    .insert(userLedgerPermissions)
    .values({ userId: user?.id ?? 0, ledgerId, role: "admin" });

  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "Prova",
      aspspName: "Santander",
      aspspCountry: "ES",
      psuType: "personal",
      status: "active",
      lastError: "",
    })
    .returning();

  const [account] = await db
    .insert(accounts)
    .values({
      connectionId: connection?.id ?? 0,
      ledgerId,
      ebAccountUid: "uid-proves",
      name: "Compte",
      product: "",
      iban: "ES0000000000000000000000",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  accountId = account?.id ?? 0;
});

describe("creating categories", () => {
  test("a subcategory inherits the parent's type", async () => {
    const parent = await categoryBySlug("ingressos-del-treball");
    const child = await createCategory(ledgerId, {
      name: "Bonus",
      // Deliberately the opposite of the parent's: it has to be ignored.
      kind: "expense",
      parentId: parent.id,
      color: "#94a3b8",
      icon: "",
    });

    expect(child.kind).toBe("income");
    expect(child.slug).toBe("ingressos-del-treball-bonus");
    expect(child.isSystem).toBe(false);
  });

  test("a third level is not allowed", async () => {
    const child = await categoryBySlug("ingressos-del-treball-bonus");
    await expect(
      createCategory(ledgerId, {
        name: "Massa endins",
        kind: "income",
        parentId: child.id,
        color: "#94a3b8",
        icon: "",
      }),
    ).rejects.toThrow(AppError);
  });

  test("two equal names give different slugs", async () => {
    const parent = await categoryBySlug("rendes");
    const a = await createCategory(ledgerId, {
      name: "Extra",
      kind: "income",
      parentId: parent.id,
      color: "#94a3b8",
      icon: "",
    });
    const b = await createCategory(ledgerId, {
      name: "Extra",
      kind: "income",
      parentId: parent.id,
      color: "#94a3b8",
      icon: "",
    });

    expect(a.slug).toBe("rendes-extra");
    expect(b.slug).toBe("rendes-extra-2");
  });

  test("it cannot hang off a parent of another workspace", async () => {
    const foreign = await categoryBySlug("habitatge", otherLedgerId);
    await expect(
      createCategory(ledgerId, {
        name: "Intrusa",
        kind: "expense",
        parentId: foreign.id,
        color: "#94a3b8",
        icon: "",
      }),
    ).rejects.toThrow();
  });
});

describe("deleting categories", () => {
  test("an empty one goes without more ado", async () => {
    const c = await createCategory(ledgerId, {
      name: "Efimera",
      kind: "expense",
      parentId: null,
      color: "#94a3b8",
      icon: "",
    });
    await deleteCategory(c.id, ledgerId);
    await expect(categoryInWorkspace(c.id, ledgerId)).rejects.toThrow();
  });

  test("the protected system ones cannot be deleted", async () => {
    const c = await categoryBySlug(SLUG_UNCATEGORIZED);
    await expect(deleteCategory(c.id, ledgerId)).rejects.toThrow(AppError);
    expect(await categoryInWorkspace(c.id, ledgerId)).toBeDefined();
  });

  test("one with subcategories asks you to move them first", async () => {
    const parent = await categoryBySlug("habitatge");
    await expect(deleteCategory(parent.id, ledgerId)).rejects.toThrow(AppError);
  });

  test("one with transactions is a 409 and nothing is moved", async () => {
    const c = await categoryBySlug("restauracio-restaurants");
    await db.insert(transactions).values({
      accountId,
      ledgerId,
      dedupKey: "prova-409",
      source: "manual",
      bookingDate: "2026-01-15",
      amount: "-12.50",
      currency: "EUR",
      status: "booked",
      description: "Sopar",
      normalizedDescription: "SOPAR",
      counterparty: "Bar",
      bankTransactionCode: "",
      categoryId: c.id,
      categorySource: "user",
      needsReview: false,
      notes: "",
      tags: [],
      isExcluded: false,
      raw: {},
    });

    await expect(deleteCategory(c.id, ledgerId)).rejects.toThrow(ConflictError);
    // And above all: the transaction is still there.
    const remain = await db
      .select()
      .from(transactions)
      .where(eq(transactions.categoryId, c.id));
    expect(remain).toHaveLength(1);
  });

  test("the destination has to be another one of the same kind and workspace", async () => {
    const c = await categoryBySlug("restauracio-restaurants");
    const income = await categoryBySlug("ingressos-del-treball");
    const foreign = await categoryBySlug("habitatge", otherLedgerId);
    for (const bad of [c.id, income.id, foreign.id]) {
      await expect(deleteCategory(c.id, ledgerId, bad)).rejects.toThrow(AppError);
    }
    expect(await categoryInWorkspace(c.id, ledgerId)).toBeDefined();
  });

  test("with a destination, everything filed under it moves and nothing is lost", async () => {
    const c = await categoryBySlug("restauracio-restaurants");
    const target = await categoryBySlug("habitatge");
    await db.insert(rules).values({
      ledgerId,
      name: "Bar",
      priority: 100,
      isActive: true,
      conditions: {},
      setCategoryId: c.id,
      setTags: [],
      source: "user",
      matchCount: 0,
    });
    const series = (categoryId: number, merchant: string) => ({
      ledgerId,
      categoryId,
      signature: `c${categoryId}|${merchant}|out`,
      label: merchant,
      cadence: "monthly" as const,
      expectedAmount: "-10.00",
      amountTolerance: "1.00",
      amountMode: "average" as const,
      intervalDays: 30,
      confidence: 1,
      occurrencesCount: 3,
      firstSeenDate: "2026-01-01",
      lastSeenDate: "2026-03-01",
      status: "active" as const,
      includeInForecast: true,
    });
    await db
      .insert(recurringSeries)
      .values([series(c.id, "a"), series(c.id, "b"), series(target.id, "b")]);

    expect(await deleteCategory(c.id, ledgerId, target.id)).toBe(1);

    const moved = await db.select().from(transactions);
    expect(moved).toMatchObject([{ categoryId: target.id, categorySource: "user" }]);
    expect(await db.select().from(rules)).toMatchObject([{ setCategoryId: target.id }]);
    const left = await db
      .select({ signature: recurringSeries.signature })
      .from(recurringSeries);
    expect(left.map((s) => s.signature).toSorted()).toEqual([
      `c${target.id}|a|out`,
      `c${target.id}|b|out`,
    ]);
    await expect(categoryInWorkspace(c.id, ledgerId)).rejects.toThrow();
  });
});

describe("the tree on Configuració", () => {
  let session: Session;
  beforeAll(async () => {
    await db.update(users).set({ isAdmin: true });
    session = await signIn("pau@exemple.cat", "provaprovaprova");
  });
  const get = async (query: string) =>
    (await requestAs(session, `/e/personal/configuracio?seccio=categories${query}`)).text();

  test("the empties are named in a line until they are asked for", async () => {
    const closed = await get("");
    expect(closed).toContain("Habitatge");
    expect(closed).toContain("buides:");
    expect(closed).not.toContain("Ingressos del treball");
    const opened = await get("&buides=1");
    expect(opened).not.toContain("buides:");
    expect(await get("&tipus=ingressos")).toContain("Ingressos del treball");
  });

  test("creating from the ingressos keeps them on screen, with the new one", async () => {
    const res = await requestAs(session, "/e/personal/categories", {
      method: "POST",
      body: new URLSearchParams({
        name: "Regals",
        kind: "income",
        parent_id: "",
        tipus: "ingressos",
      }),
    });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Regals");
    expect(html).toContain('value="ingressos"');
  });

  test("a name that is not valid keeps what was typed", async () => {
    const c = await categoryBySlug("habitatge");
    const long = "x".repeat(200);
    const res = await requestAs(session, `/e/personal/categories/${c.id}`, {
      method: "PATCH",
      body: new URLSearchParams({ name: long }),
    });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain(long);
  });

  test("deleting asks where the movements go, and then moves them", async () => {
    const c = await categoryBySlug("habitatge-lloguer-o-hipoteca");
    const target = await categoryBySlug("habitatge");
    await db.update(transactions).set({ categoryId: c.id });

    const question = await requestAs(
      session,
      `/e/personal/categories/${c.id}/fragment/esborra`,
    );
    const html = await question.text();
    expect(html).toContain("1 moviment");
    expect(html).toContain('name="destinacio"');
    expect(html).not.toContain(`<option value="${c.id}"`);

    const url = `/e/personal/categories/${c.id}`;
    expect((await requestAs(session, url, { method: "DELETE" })).status).toBe(409);
    const done = await requestAs(session, `${url}?destinacio=${target.id}`, {
      method: "DELETE",
    });
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("mogut 1 moviment");
    expect(await db.select().from(transactions)).toMatchObject([{ categoryId: target.id }]);
  });
});

describe("the picker's options", () => {
  test("they go in two-level groups", async () => {
    const groups = await categoryOptions(ledgerId);
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.options.length).toBeGreaterThan(0);
    }
  });

  test("categories can be excluded", async () => {
    const c = await categoryBySlug("habitatge");
    const groups = await categoryOptions(ledgerId, [c.id]);
    const ids = groups.flatMap((g) => g.options.map((o) => o.value));
    expect(ids).not.toContain(c.id);
  });

  test("only this workspace's appear", async () => {
    const groups = await categoryOptions(ledgerId);
    const ids = groups.flatMap((g) => g.options.map((o) => o.value));
    const foreignKeys = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.ledgerId, otherLedgerId));
    for (const foreign of foreignKeys) {
      expect(ids).not.toContain(foreign.id);
    }
  });
});
