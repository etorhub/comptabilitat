/**
 * The Moviments list: day totals, the tab and selection counts, and the forms
 * of the side panel.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { eq, sum } from "drizzle-orm";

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
import { addMonths, todayLocal } from "../src/lib/time.ts";
import { countableTransactions } from "../src/services/filters.ts";
import {
  listTransactions,
  merchantOptions,
  selectionTotal,
  tabCounts,
} from "../src/services/transactions.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

let ownId = 0;
let otherId = 0;
let ownRows: number[] = [];
let foreignRow = 0;
let ownAccountId = 0;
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
        iban: ledgerId === ownId ? "ES000000111111222222" : "ES999999333333444444",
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
  ownAccountId = own?.id ?? 0;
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

/** A day of the month `back` months before this one. */
function monthsAgo(back: number): string {
  return `${addMonths(todayLocal().slice(0, 7), -back)}-01`;
}

describe("the period and its filters", () => {
  const table = async (query: string) =>
    (await requestAs(session, `/e/personal/moviments/fragment/taula${query}`)).text();
  const csv = async (query: string) =>
    (await requestAs(session, `/e/personal/moviments/moviments.csv${query}`)).text();

  beforeEach(async () => {
    await db.delete(transactions);
    const [merchant] = await db
      .insert(merchants)
      .values({
        ledgerId: ownId,
        normalizedName: "repsol",
        displayName: "Repsol",
        categorySource: "none",
        isConfirmed: false,
        transactionCount: 0,
      })
      .returning();
    const add = (
      dedupKey: string,
      bookingDate: string,
      amount: string,
      extra: { description: string; merchantId?: number; displayDescription?: string },
    ) =>
      db.insert(transactions).values({
        accountId: ownAccountId,
        ledgerId: ownId,
        dedupKey,
        source: "manual",
        bookingDate,
        amount,
        currency: "EUR",
        status: "booked",
        normalizedDescription: extra.description,
        counterparty: "",
        bankTransactionCode: "",
        categorySource: "none",
        needsReview: false,
        notes: "",
        tags: [],
        isExcluded: false,
        raw: {},
        ...extra,
      });
    await add("now", monthsAgo(0), "-10.00", {
      description: "Gasolina",
      merchantId: merchant?.id ?? 0,
    });
    await add("hidden", monthsAgo(0), "-500.00", {
      description: "Secret",
      merchantId: merchant?.id ?? 0,
      displayDescription: "Regal",
    });
    await add("old", monthsAgo(3), "-70.00", { description: "Antic" });
  });

  test("with nothing chosen the list and the CSV are this month", async () => {
    const html = await table("");
    expect(html).toContain("Gasolina");
    expect(html).not.toContain("Antic");
    expect(await csv("")).not.toContain("Antic");
  });

  test("the button reaches back to the month that has something", async () => {
    expect(await table("")).toContain(`data-des="${monthsAgo(3)}"`);
    const older = await table(`?des=${monthsAgo(3)}`);
    expect(older).toContain("Antic");
    expect(older).not.toContain("data-des=");
  });

  test("a search with no period looks across all history", async () => {
    expect(await table("?cerca=antic")).toContain("Antic");
  });

  test("the amount bounds ignore the sign", async () => {
    const html = await table("?import_min=100&import_max=600,5");
    expect(html).toContain("Regal");
    expect(html).not.toContain("Gasolina");
    expect(await csv("?import_max=20")).toContain("Gasolina");
    expect(await csv("?import_max=20")).not.toContain("Regal");
  });

  test("the merchant filter never finds a masked movement", async () => {
    const [merchant] = await merchantOptions(ownId);
    const html = await table(`?comerc=${merchant?.value}`);
    expect(html).toContain("Repsol");
    expect(html).not.toContain("Regal");
    expect(html).toContain("1</span> moviment");
  });

  test("the period chip and the export follow the filters", async () => {
    const html = await table("?des=2026-07-01&fins=2026-07-31");
    expect(html).toContain("Juliol 2026");
    expect(html).toContain("moviments.csv?des=2026-07-01&amp;fins=2026-07-31");
  });
});

describe("the detail panel's actions", () => {
  const panel = async (id: number) =>
    (await requestAs(session, `/e/personal/moviments/${id}/fragment/detall`)).text();

  test("a note is saved and comes back in the panel", async () => {
    const res = await post(`/e/personal/moviments/${ownRows[0]}/nota`, { nota: "Per al pis" });
    expect(res.status).toBe(200);
    expect(await panel(ownRows[0] ?? 0)).toContain(">Per al pis</textarea>");
  });

  test("leaving a movement out of the reports, and putting it back", async () => {
    const base = `/e/personal/moviments/${ownRows[0]}/informes`;
    expect(await (await post(base, { exclou: "1" })).text()).toContain(
      "Torna&#39;l als informes",
    );
    expect((await monthly())[0]).toBe("-20.20");
    expect(await (await post(base, { exclou: "0" })).text()).toContain(
      "Deixa&#39;l fora dels informes",
    );
    expect((await monthly())[0]).toBe("-30.30");
  });

  test("another workspace's movement cannot be noted or excluded", async () => {
    expect((await post(`/e/personal/moviments/${foreignRow}/nota`, { nota: "x" })).status).toBe(
      404,
    );
    expect(
      (await post(`/e/personal/moviments/${foreignRow}/informes`, { exclou: "1" })).status,
    ).toBe(404);
  });

  test("the IBAN is masked and a masked movement shows no bank concept", async () => {
    await post(`/e/personal/moviments/${ownRows[0]}/concepte`, {
      display_description: "Regal",
    });
    const html = await panel(ownRows[0] ?? 0);
    expect(html).toContain("Amagat");
    // The menu of «Coberta per» names other movements, which are not masked.
    const own = html.replace(/<select[\s\S]*?<\/select>/g, "");
    expect(own).not.toContain("Floristeria");
    expect(html).not.toContain("ES000000111111222222");
  });

  test("the rule sentence says what is stored", async () => {
    const [category] = await db
      .insert(categories)
      .values({
        ledgerId: ownId,
        slug: "flors",
        name: "Flors",
        color: "#112233",
        icon: "",
        kind: "expense",
        position: 0,
        isSystem: false,
      })
      .returning();
    const [merchant] = await db
      .insert(merchants)
      .values({
        ledgerId: ownId,
        normalizedName: "floristeria",
        displayName: "Alfons",
        categorySource: "user",
        defaultCategoryId: category?.id ?? 0,
        isConfirmed: true,
        transactionCount: 1,
      })
      .returning();
    await db
      .update(transactions)
      .set({ merchantId: merchant?.id ?? 0 })
      .where(eq(transactions.id, ownRows[0] ?? 0));

    const html = (await panel(ownRows[0] ?? 0)).replace(/\s+/g, " ");
    expect(html).toContain(
      "Tots els moviments d&#39;<b>Alfons</b> van a Flors, en aquest espai.",
    );
    expect(html).toContain('data-recorda="1"');
  });
});

describe("the account under a movement", () => {
  const label = async () => {
    const { items } = await listTransactions(ownId, unfiltered);
    return items.find((item) => item.id === ownRows[0])?.accountLabel;
  };
  const addAccount = async (name: string, iban: string) => {
    const [own] = await db.select().from(accounts).where(eq(accounts.id, ownAccountId));
    if (!own) throw new Error("no account");
    const { id: _id, ...rest } = own;
    await db.insert(accounts).values({ ...rest, ebAccountUid: `uid-${iban}`, name, iban });
  };

  test("the espai's only account is not named, in the list or in the panel", async () => {
    // The other espai has an account with this same name: it does not count.
    await db
      .update(accounts)
      .set({ name: "TITULAR INVENTAT" })
      .where(eq(accounts.id, ownAccountId));
    expect(await label()).toBeNull();

    // The account filter names it too, so look only at the line under a movement.
    const pages = ["moviments?periode=tot", `moviments/${ownRows[0] ?? 0}/fragment/detall`];
    for (const path of pages) {
      const html = await (await requestAs(session, `/e/personal/${path}`)).text();
      expect(html).toContain("Floristeria");
      expect(html).not.toMatch(/class="m-meta">\s*TITULAR/);
    }
  });

  test("accounts with different names go by their name", async () => {
    await addAccount("Estalvis", "ES000000111111333333");
    expect(await label()).toBe("Compte");
  });

  test("accounts that share the holder's name go by their last digits", async () => {
    await addAccount("COMPTE ", "ES000000111111333333");
    expect(await label()).toBe("Compte ·2222");
  });

  test("a second copy of the same account is not another account", async () => {
    await addAccount("Compte", "ES000000111111222222");
    expect(await label()).toBeNull();
  });
});

/** What the reports count for this workspace in February 2026, per day listed. */
async function monthly(): Promise<string[]> {
  const rows = await db
    .select({ total: sum(transactions.amount) })
    .from(transactions)
    .where(countableTransactions({ workspaces: ownId, des: "2026-02-10", to: "2026-02-10" }));
  return rows.map((r) => r.total ?? "0.00");
}
