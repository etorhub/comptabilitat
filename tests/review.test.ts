/**
 * Accepting a comerç from Per revisar.
 *
 * A database is needed:
 *   DATABASE_URL=postgresql://comptabilitat:comptabilitat@127.0.0.1:5432/comptabilitat_test
 *
 * The rule is saved in this espai. Pending moviments a person had not already
 * categorised take the category. Other espais change only when the box is
 * ticked, and only where the slug already exists.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { attributeOf } from "htmx-contract";
import { and, eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  bankConnections,
  categories,
  ledgers,
  merchants,
  rules,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { seedCategories } from "../src/services/seed.ts";
import { app } from "../src/server.ts";
import { PASSWORD, signIn } from "./helpers.ts";

let personalId = 0;
let calellaId = 0;
let accountPersonal = 0;
let session = { cookie: "", csrf: "" };
let seq = 0;

async function send(url: string, body: Record<string, string>): Promise<Response> {
  return app.request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: session.cookie,
      "X-CSRF-Token": session.csrf,
      "HX-Request": "true",
    },
    body: new URLSearchParams(body).toString(),
  });
}

async function category(ledgerId: number, slug = "alimentacio-supermercat") {
  const [row] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.ledgerId, ledgerId), eq(categories.slug, slug)))
    .limit(1);
  if (!row) throw new Error(`falta la categoria ${slug}`);
  return row;
}

async function merchant(
  ledgerId: number,
  name: string,
  extra: Partial<typeof merchants.$inferInsert> = {},
) {
  const [row] = await db
    .insert(merchants)
    .values({
      ledgerId,
      normalizedName: name,
      displayName: name.charAt(0) + name.slice(1).toLowerCase(),
      categorySource: "none",
      isConfirmed: false,
      transactionCount: 0,
      ...extra,
    })
    .returning();
  if (!row) throw new Error("no s'ha pogut crear el comerç");
  return row;
}

async function movement(options: {
  ledgerId?: number;
  accountId?: number;
  merchantId?: number | null;
  amount?: string;
  day?: string;
  categoryId?: number | null;
  categorySource?: "none" | "user" | "merchant";
  needsReview?: boolean;
}) {
  seq += 1;
  const ledgerId = options.ledgerId ?? personalId;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: options.accountId ?? accountPersonal,
      ledgerId,
      dedupKey: `revisio-${String(seq)}`,
      source: "enablebanking",
      bookingDate: options.day ?? "2026-11-16",
      amount: options.amount ?? "-10.00",
      currency: "EUR",
      status: "booked",
      description: "COMPRA MERCADONA",
      normalizedDescription: "MERCADONA",
      counterparty: "",
      bankTransactionCode: "",
      merchantId: options.merchantId ?? null,
      categoryId: options.categoryId ?? null,
      categorySource: options.categorySource ?? "none",
      needsReview: options.needsReview ?? true,
      notes: "",
      tags: [],
      isExcluded: false,
      raw: {},
    })
    .returning();
  if (!row) throw new Error("no s'ha pogut crear el moviment");
  return row;
}

async function readTx(id: number) {
  const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
  if (!row) throw new Error("el moviment ha desaparegut");
  return row;
}

async function readMerchant(id: number) {
  const [row] = await db.select().from(merchants).where(eq(merchants.id, id));
  if (!row) throw new Error("el comerç ha desaparegut");
  return row;
}

beforeEach(async () => {
  seq = 0;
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
        name: code === "personal" ? "Personal" : "Calella",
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
  personalId = workspaces.find((row) => row.code === "personal")?.id ?? 0;
  calellaId = workspaces.find((row) => row.code === "calella")?.id ?? 0;
  await seedCategories(personalId);
  await seedCategories(calellaId);

  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "S",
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
      ledgerId: personalId,
      ebAccountUid: "uid-rv-1",
      name: "C",
      product: "",
      iban: "ES00",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  accountPersonal = account?.id ?? 0;

  const [person] = await db
    .insert(users)
    .values({
      email: "revisio@exemple.cat",
      fullName: "Revisio",
      passwordHash: await hashPassword(PASSWORD),
      isAdmin: false,
      isActive: true,
    })
    .returning();

  await db.insert(userLedgerPermissions).values([
    { userId: person?.id ?? 0, ledgerId: personalId, role: "admin" },
    { userId: person?.id ?? 0, ledgerId: calellaId, role: "editor" },
  ]);

  session = await signIn("revisio@exemple.cat");
});

describe("the review queue", () => {
  test("two pending moviments of one comerç are one row", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    await movement({ merchantId: shop.id, day: "2026-11-16", amount: "-10.00" });
    await movement({ merchantId: shop.id, day: "2026-11-28", amount: "-6.50" });

    const res = await app.request("/e/personal/moviments?vista=revisar", {
      headers: { Cookie: session.cookie },
    });
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body.match(/class="review-row/g)).toHaveLength(1);
    expect(body).toContain("2 moviments de 1 comerç espera categoria");
    expect(body).toContain("16–28 nov.");
    expect(body).toContain("−16,50");
  });
});

describe("accepting a comerç", () => {
  test("writes one rule and categorises only pending rows a person had not decided", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    const restaurants = await category(personalId, "restauracio-restaurants");
    const pending = await movement({
      merchantId: shop.id,
      categoryId: supermercat.id,
      categorySource: "merchant",
    });
    const decided = await movement({
      merchantId: shop.id,
      day: "2026-11-17",
      categoryId: restaurants.id,
      categorySource: "user",
      needsReview: true,
    });
    const leftAlone = await movement({
      merchantId: shop.id,
      day: "2026-11-18",
      categoryId: restaurants.id,
      categorySource: "user",
      needsReview: false,
    });

    const res = await send("/e/personal/moviments/revisio/accepta", {
      clau: `m-${String(shop.id)}`,
      category_id: String(supermercat.id),
      fets: "0",
    });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("Desfés");

    const rule = await readMerchant(shop.id);
    expect(rule.defaultCategoryId).toBe(supermercat.id);
    expect(rule.categorySource).toBe("user");
    expect(rule.isConfirmed).toBe(true);

    const pendingRow = await readTx(pending.id);
    expect(pendingRow.categoryId).toBe(supermercat.id);
    expect(pendingRow.categorySource).toBe("user");
    expect(pendingRow.needsReview).toBe(false);

    const decidedRow = await readTx(decided.id);
    expect(decidedRow.categoryId).toBe(restaurants.id);
    expect(decidedRow.needsReview).toBe(false);

    const untouched = await readTx(leftAlone.id);
    expect(untouched.categoryId).toBe(restaurants.id);
    expect(untouched.needsReview).toBe(false);
    expect(untouched.updatedAt.getTime()).toBe(leftAlone.updatedAt.getTime());
  });

  test("an unticked recorda still clears the queue and does not save the rule", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    const pending = await movement({
      merchantId: shop.id,
      categorySource: "merchant",
      categoryId: supermercat.id,
    });

    const res = await send("/e/personal/moviments/revisio/accepta", {
      clau: `m-${String(shop.id)}`,
      category_id: String(supermercat.id),
      recorda_comerc: "0",
      fets: "0",
    });
    expect(res.status).toBe(200);

    const rule = await readMerchant(shop.id);
    expect(rule.defaultCategoryId).toBeNull();
    expect(rule.isConfirmed).toBe(false);
    expect((await readTx(pending.id)).needsReview).toBe(false);
  });

  test("an unticked recorda does not copy the rule to another espai", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    await category(calellaId);
    await movement({ merchantId: shop.id });

    const res = await send("/e/personal/moviments/revisio/accepta", {
      clau: `m-${String(shop.id)}`,
      category_id: String(supermercat.id),
      recorda_comerc: "0",
      tambe: "1",
      fets: "0",
    });
    expect(res.status).toBe(200);

    const elsewhere = await db
      .select()
      .from(merchants)
      .where(eq(merchants.ledgerId, calellaId));
    expect(elsewhere).toHaveLength(0);
  });

  test("a rename changes the display name only", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    await movement({ merchantId: shop.id });

    const res = await send("/e/personal/moviments/revisio/accepta", {
      clau: `m-${String(shop.id)}`,
      category_id: String(supermercat.id),
      nom_comerc: "El mercat",
      fets: "0",
    });
    expect(res.status).toBe(200);

    const rule = await readMerchant(shop.id);
    expect(rule.displayName).toBe("El mercat");
    expect(rule.normalizedName).toBe("MERCADONA");
  });

  test("other espais stay put unless the box is ticked", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    await movement({ merchantId: shop.id });

    await send("/e/personal/moviments/revisio/accepta", {
      clau: `m-${String(shop.id)}`,
      category_id: String(supermercat.id),
      fets: "0",
    });

    const elsewhere = await db
      .select()
      .from(merchants)
      .where(eq(merchants.ledgerId, calellaId));
    expect(elsewhere).toHaveLength(0);
  });

  test("a ticked box copies the rule where the slug exists, and creates a missing comerç", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    const there = await category(calellaId);
    await movement({ merchantId: shop.id });

    const res = await send("/e/personal/moviments/revisio/accepta", {
      clau: `m-${String(shop.id)}`,
      category_id: String(supermercat.id),
      tambe: "1",
      fets: "0",
    });
    expect(res.status).toBe(200);

    const [copied] = await db
      .select()
      .from(merchants)
      .where(and(eq(merchants.ledgerId, calellaId), eq(merchants.normalizedName, "MERCADONA")));
    expect(copied?.defaultCategoryId).toBe(there.id);
    expect(copied?.categorySource).toBe("user");
    expect(copied?.isConfirmed).toBe(true);
    expect(copied?.transactionCount).toBe(0);
  });

  test("a missing slug is skipped and named", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const [onlyHere] = await db
      .insert(categories)
      .values({
        ledgerId: personalId,
        slug: "nomes-aqui",
        name: "Només aquí",
        kind: "expense",
        color: "#112233",
        icon: "",
        isSystem: false,
        position: 80,
        parentId: null,
      })
      .returning();
    await movement({ merchantId: shop.id });

    const res = await send("/e/personal/moviments/revisio/accepta", {
      clau: `m-${String(shop.id)}`,
      category_id: String(onlyHere?.id ?? 0),
      tambe: "1",
      fets: "0",
    });
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain("Calella no té aquesta categoria.");

    const elsewhere = await db
      .select()
      .from(merchants)
      .where(eq(merchants.ledgerId, calellaId));
    expect(elsewhere).toHaveLength(0);
  });
});

describe("the category menu", () => {
  test("an unticked row changes only that moviment", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    const restaurants = await category(personalId, "restauracio-restaurants");
    const pending = await movement({ merchantId: shop.id });
    const decided = await movement({
      merchantId: shop.id,
      day: "2026-11-18",
      categoryId: restaurants.id,
      categorySource: "user",
      needsReview: false,
    });

    const res = await send(`/e/personal/moviments/${String(pending.id)}/categoria`, {
      category_id: String(supermercat.id),
      recorda_comerc: "0",
    });
    expect(res.status).toBe(200);

    expect((await readTx(pending.id)).categoryId).toBe(supermercat.id);
    expect((await readTx(decided.id)).categoryId).toBe(restaurants.id);
    expect((await readMerchant(shop.id)).defaultCategoryId).toBeNull();
  });

  test("Crea i aplica inherits the parent's colour and kind", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const parent = await category(personalId, "alimentacio");
    const pending = await movement({ merchantId: shop.id });

    const res = await send("/e/personal/moviments/menu/crea", {
      nom: "Formatge",
      pare: String(parent.id),
      origen: "moviment",
      moviment: String(pending.id),
      recorda_comerc: "0",
    });
    expect(res.status).toBe(200);

    const [created] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.ledgerId, personalId), eq(categories.name, "Formatge")));
    expect(created).toBeTruthy();
    if (!created) return;
    expect(created.kind).toBe(parent.kind);
    expect(created.color).toBe(parent.color);
    expect(created.parentId).toBe(parent.id);
    expect((await readTx(pending.id)).categoryId).toBe(created.id);
    expect((await readMerchant(shop.id)).isConfirmed).toBe(false);
  });
});

describe("Recorda-ho from a single row", () => {
  test("covers the pending rows with no category, and rewrites none", async () => {
    const shop = await merchant(personalId, "MERCADONA");
    const supermercat = await category(personalId);
    const restaurants = await category(personalId, "restauracio-restaurants");
    const chosen = await movement({ merchantId: shop.id });
    const waiting = await movement({ merchantId: shop.id, day: "2026-11-17" });
    const proposed = await movement({
      merchantId: shop.id,
      day: "2026-11-18",
      categoryId: restaurants.id,
      categorySource: "merchant",
    });

    const res = await send(`/e/personal/moviments/${String(chosen.id)}/categoria`, {
      category_id: String(supermercat.id),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Refresh")).toBe("true");

    expect((await readTx(waiting.id)).categoryId).toBe(supermercat.id);
    expect((await readTx(waiting.id)).needsReview).toBe(false);
    expect((await readTx(proposed.id)).categoryId).toBe(restaurants.id);
    expect((await readTx(proposed.id)).needsReview).toBe(true);
  });
});

describe("accepting every proposal", () => {
  test("skips rows with no proposal, and Desfés restores until it expires", async () => {
    const withProposal = await merchant(personalId, "MERCADONA");
    const without = await merchant(personalId, "LLIBRERIA");
    const supermercat = await category(personalId);
    const pending = await movement({
      merchantId: withProposal.id,
      categoryId: supermercat.id,
      categorySource: "merchant",
    });
    const stays = await movement({ merchantId: without.id, day: "2026-11-20" });

    const accepted = await send("/e/personal/moviments/revisio/accepta-propostes", {
      fets: "1",
    });
    const body = await accepted.text();
    expect(accepted.status).toBe(200);
    expect(body).toContain("acceptat 1 proposta");
    expect(body).toContain("Desfés");
    expect((await readTx(pending.id)).categorySource).toBe("user");
    expect((await readTx(stays.id)).needsReview).toBe(true);
    expect((await readMerchant(without.id)).isConfirmed).toBe(false);

    const token = await attributeOf(body, 'input[name="testimoni"]', "value");
    expect(token).toBeTruthy();

    const elsewhere = await send("/e/calella/moviments/revisio/desfes", {
      testimoni: token ?? "",
      fets: "2",
    });
    expect(elsewhere.status).toBe(422);
    expect((await readTx(pending.id)).categorySource).toBe("user");

    const undone = await send("/e/personal/moviments/revisio/desfes", {
      testimoni: token ?? "",
      fets: "2",
    });
    expect(undone.status).toBe(200);
    const restored = await readTx(pending.id);
    expect(restored.categorySource).toBe("merchant");
    expect(restored.categoryId).toBe(supermercat.id);
    expect(restored.needsReview).toBe(true);
    expect((await readMerchant(withProposal.id)).isConfirmed).toBe(false);

    const forged = await send("/e/personal/moviments/revisio/desfes", {
      testimoni: "no-es-un-testimoni",
      fets: "2",
    });
    expect(forged.status).toBe(422);

    await Bun.sleep(6200);
    const expired = await send("/e/personal/moviments/revisio/desfes", {
      testimoni: token ?? "",
      fets: "2",
    });
    expect(expired.status).toBe(422);
    expect(await expired.text()).toContain("El termini per desfer ha passat");
  }, 15000);
});
