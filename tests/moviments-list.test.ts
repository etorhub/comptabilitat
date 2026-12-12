/**
 * The Moviments list: day totals, the tab and selection counts, and the forms
 * of the side panel.
 */

import { beforeEach, describe, expect, test } from "bun:test";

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
import { listTransactions, selectionTotal, tabCounts } from "../src/services/transactions.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

let ownId = 0;
let otherId = 0;
let ownRows: number[] = [];
let foreignRow = 0;
let session: Session = { cookie: "", csrf: "" };

const unfiltered = {
  accountId: null,
  dateFrom: null,
  dateTo: null,
  categoryIds: [],
  merchantId: null,
  search: "",
  tag: "",
  operationType: [],
  cards: [],
  onlyReview: false,
  onlyUnclassified: false,
  includeTransfers: false,
  limit: 50,
  offset: 0,
};

function post(url: string, body: Record<string, string>) {
  return requestAs(session, url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "HX-Request": "true" },
    body: new URLSearchParams(body).toString(),
  });
}

beforeEach(async () => {
  await db.delete(transactions);
  await db.delete(rules);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  const spaces = await db
    .insert(ledgers)
    .values(
      ["personal", "calella"].map((code, position) => ({
        code,
        name: code,
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position,
        isActive: true,
        alertRecipients: [],
      })),
    )
    .returning();
  ownId = spaces.find((s) => s.code === "personal")?.id ?? 0;
  otherId = spaces.find((s) => s.code === "calella")?.id ?? 0;

  const [user] = await db
    .insert(users)
    .values({
      email: "editor@exemple.cat",
      fullName: "Editor",
      passwordHash: await hashPassword(PASSWORD),
      isAdmin: false,
      isActive: true,
    })
    .returning();
  await db
    .insert(userLedgerPermissions)
    .values({ userId: user?.id ?? 0, ledgerId: ownId, role: "editor" });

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
  const [own, other] = await db
    .insert(accounts)
    .values(
      [ownId, otherId].map((ledgerId) => ({
        connectionId: connection?.id ?? 0,
        ledgerId,
        ebAccountUid: `uid-${ledgerId}`,
        name: "Compte",
        product: "",
        iban: `ES00${ledgerId}`,
        currency: "EUR",
        cashAccountType: "CACC",
        usage: "PRIV",
        isActive: true,
        raw: {},
      })),
    )
    .returning();

  const row = (
    ledgerId: number,
    accountId: number,
    dedupKey: string,
    bookingDate: string,
    amount: string,
  ) => ({
    accountId,
    ledgerId,
    dedupKey,
    source: "manual" as const,
    bookingDate,
    amount,
    currency: "EUR",
    status: "booked" as const,
    description: "Floristeria",
    normalizedDescription: "FLORISTERIA",
    counterparty: "",
    bankTransactionCode: "",
    categoryId: null,
    categorySource: "none" as const,
    needsReview: false,
    notes: "",
    tags: [],
    isExcluded: false,
    raw: {},
  });

  const inserted = await db
    .insert(transactions)
    .values([
      row(ownId, own?.id ?? 0, "a", "2026-02-10", "-10.10"),
      row(ownId, own?.id ?? 0, "b", "2026-02-10", "-20.20"),
      row(ownId, own?.id ?? 0, "c", "2026-02-09", "5.00"),
      row(otherId, other?.id ?? 0, "d", "2026-02-10", "-999.00"),
    ])
    .returning();
  ownRows = inserted.filter((t) => t.ledgerId === ownId).map((t) => t.id);
  foreignRow = inserted.find((t) => t.ledgerId === otherId)?.id ?? 0;
  session = await signIn("editor@exemple.cat");
});

describe("totals", () => {
  test("a day cut by pagination keeps the total of the whole day", async () => {
    const first = await listTransactions(ownId, { ...unfiltered, limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.dayTotals).toEqual({ "2026-02-10": "-30.30" });
    expect(first.totalAmount).toBe("-25.30");
  });

  test("the selection never counts another workspace's movement", async () => {
    expect(await selectionTotal(ownId, [...ownRows, foreignRow])).toEqual({
      count: 3,
      total: "-25.30",
    });
    const res = await requestAs(
      session,
      `/e/personal/moviments/fragment/seleccio?moviment=${ownRows[0]}&moviment=${foreignRow}&moviment=99999999999`,
    );
    const html = await res.text();
    expect(html).toContain("seleccionat");
    expect(html).not.toContain("999");
  });

  test("the tab counts are what each tab lists", async () => {
    expect(await tabCounts(ownId)).toEqual({ all: 3, transfers: 0 });
  });
});

describe("the side panel", () => {
  test("a change from the panel returns the row and the panel", async () => {
    const res = await post(`/e/personal/moviments/${ownRows[0]}/concepte`, {
      display_description: "Flors",
      detall: "1",
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`id="moviment-${ownRows[0]}"`);
    expect(html).toContain('hx-swap-oob="innerHTML:#detall"');
    // Outside a <template> the parser empties the panel's forms: see rowResponse.
    expect(html).toMatch(/<template>\s*<div hx-swap-oob="innerHTML:#detall">/);
  });

  test("a refused form comes back in the panel with what was typed", async () => {
    const res = await post(`/e/personal/moviments/${ownRows[0]}/etiquetes`, {
      nova_etiqueta: "a,b",
      detall: "1",
    });
    expect(res.status).toBe(422);
    expect(res.headers.get("HX-Retarget")).toBe("#detall");
    expect(await res.text()).toContain('value="a,b"');
  });

  test("another workspace's movement is a 404", async () => {
    const res = await requestAs(session, `/e/personal/moviments/${foreignRow}/fragment/detall`);
    expect(res.status).toBe(404);
  });
});
