/**
 * Movements without the bank's words, in everything that names one.
 *
 * What is stored does not change: the merchant memory and the deduplication
 * hang off the bank's text. So it is cleaned when it is read, part of it in SQL.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { eq, isNotNull } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  bankConnections,
  categories,
  ledgers,
  merchants,
  transactions,
} from "../src/db/schema/index.ts";
import { resolveCounterparty } from "../src/services/contraparts.ts";
import { merchantBreakdown } from "../src/services/reports.ts";
import { seedCategories } from "../src/services/seed.ts";
import { acceptReview, loadReview } from "../src/services/review.ts";
import {
  listTransactions,
  merchantOptions,
  transactionInWorkspace,
} from "../src/services/transactions.ts";
import { espaiUi } from "../src/lib/espai-color.ts";

let ledgerId = 0;
let accountId = 0;
let categoryId = 0;

const FILTERS = {
  accountId: null,
  dateFrom: null,
  dateTo: null,
  categoryIds: [],
  merchantId: null,
  search: "",
  tag: null,
  operationType: [],
  cards: [],
  onlyReview: false,
  onlyUnclassified: false,
  includeTransfers: true,
  limit: 50,
  offset: 0,
};

beforeEach(async () => {
  await db.delete(transactions);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(ledgers);

  const [workspace] = await db
    .insert(ledgers)
    .values({
      code: "personal",
      name: "Personal",
      description: "",
      currency: "EUR",
      color: "#2563eb",
      colorUi: espaiUi("#2563eb"),
      overdraftThreshold: "0.00",
      position: 0,
      isActive: true,
      alertRecipients: [],
    })
    .returning();
  ledgerId = workspace?.id ?? 0;

  await seedCategories(ledgerId);
  const leaves = await db.select().from(categories).where(isNotNull(categories.parentId));
  categoryId = leaves[0]?.id ?? 0;

  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "P",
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
      ebAccountUid: "uid-net",
      name: "Compte",
      product: "",
      iban: "ES00",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  accountId = account?.id ?? 0;
});

/** A movement as the import writes it, merchant included. */
async function imported(description: string): Promise<number> {
  const counterparty = await resolveCounterparty(ledgerId, {
    description,
    counterparty: "",
    bookingDate: "2026-03-01",
  });
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      ledgerId,
      source: "manual",
      dedupKey: description,
      bookingDate: "2026-03-01",
      amount: "-10.00",
      currency: "EUR",
      status: "booked",
      description,
      normalizedDescription: counterparty.normalizedKey,
      counterparty: "",
      bankTransactionCode: "",
      merchantId: counterparty.merchantId,
      categoryId: null,
      categorySource: "none",
      needsReview: true,
      notes: "",
      tags: [],
      isExcluded: false,
      raw: {},
    })
    .returning({ id: transactions.id });
  return row?.id ?? 0;
}

const BIZUM = "BIZUM DE ANNA MARIA ROCA VILA CONCEPTO Pizzes del Pau";
const TRANSFER = "TRANSFERENCIA DE PAU ROCA VILA, CONCEPTO Lloguer del pis.";
const CONTACTLESS = "Transaccion Contactless en Forn de Pa Sant Jordi";

describe("the name of a movement", () => {
  test("is the concept, and the bank's text stays at hand", async () => {
    for (const [text, title] of [
      [BIZUM, "BIZUM - Pizzes del Pau"],
      [TRANSFER, "Lloguer del pis."],
      // The stored merchant is «Transaccion Contactless en Forn de Pa».
      [CONTACTLESS, "Forn de Pa Sant Jordi"],
    ] as const) {
      const view = await transactionInWorkspace(await imported(text), ledgerId);
      expect(view.title).toBe(title);
      expect(view.descriptionHint).toBe(text);
    }
  });

  test("is the merchant's when a person wrote it", async () => {
    for (const text of [BIZUM, TRANSFER, CONTACTLESS]) {
      const { merchantId } = await transactionInWorkspace(await imported(text), ledgerId);
      await db
        .update(merchants)
        .set({ displayName: "Internet en família" })
        .where(eq(merchants.id, merchantId ?? 0));
    }
    const { items } = await listTransactions(ledgerId, FILTERS);
    expect(items.map((item) => item.title)).toEqual(
      Array.from({ length: 3 }, () => "Internet en família"),
    );
  });

  test("is found by what the screen says and by what the bank said", async () => {
    const id = await imported(BIZUM);
    await imported(CONTACTLESS);
    for (const search of ["BIZUM - Pizzes", "pizzes del pau", "anna maria", BIZUM]) {
      const { items } = await listTransactions(ledgerId, { ...FILTERS, search });
      expect(items.map((item) => item.id)).toEqual([id]);
    }
  });
});

test("merchants lose the bank's words, and those that read the same are one line", async () => {
  await imported("Transaccion Contactless en Forn Vila");
  await imported("PAGO MOVIL EN FORN VILA, GIRONA ES");

  const options = await merchantOptions(ledgerId);
  expect(options.map(({ text }) => text)).toEqual(["Forn Vila", "Forn Vila"]);

  const parts = await merchantBreakdown([ledgerId], null, null);
  expect(parts).toEqual([{ merchantName: "Forn Vila", amount: "20.00", transactions: 2 }]);

  const { groups } = await loadReview(ledgerId);
  expect(groups.map(({ displayName, caption }) => [displayName, caption])).toEqual([
    ["Forn Vila", null],
    ["Forn Vila", null],
  ]);

  // Accepting the name the queue shows does not write it.
  for (const { key } of groups) {
    await acceptReview({
      ledgerId,
      userId: 0,
      key,
      categoryId,
      remember: true,
      displayName: "Forn Vila",
      alsoOthers: false,
    });
  }

  // The memory keeps the two keys it had.
  const stored = await db
    .select({ key: merchants.normalizedName, name: merchants.displayName })
    .from(merchants);
  expect(stored.map(({ name }) => name).toSorted()).toEqual([
    "Forn Vila",
    "Transaccion Contactless en Forn Vila",
  ]);
  expect(stored.map(({ key }) => key).toSorted()).toEqual([
    "FORN VILA",
    "TRANSACCION CONTACTLESS EN FORN VILA",
  ]);
});
