/**
 * The Transferències tab and Informes › Categories.
 *
 * Two espais with a transfer between them, read by somebody who can open both
 * and by somebody who can open one. The second must not learn that the other
 * exists from the name of its account.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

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
import { categoryTrends } from "../src/services/reports.ts";
import { money } from "../src/lib/money.ts";
import {
  listFilters,
  transactionFiltersSchema,
} from "../src/routes/transactions/transactions.schema.ts";
import { listTransactions, tabCounts } from "../src/services/transactions.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

const year = todayLocal().slice(0, 4);
const list = "/e/personal/moviments?vista=transferencies";

let personal = 0;
let both: Session;
let one: Session;
let crossLeg = 0;
let foreignLeg = 0;
let transport = 0;

const text = async (session: Session, url: string) => (await requestAs(session, url)).text();

beforeAll(async () => {
  for (const table of [
    transactions,
    rules,
    merchants,
    accounts,
    bankConnections,
    categories,
    userLedgerPermissions,
    users,
    ledgers,
  ]) {
    await db.delete(table);
  }

  const spaces = await db
    .insert(ledgers)
    .values(
      ["Personal", "Calella"].map((name, position) => ({
        code: name.toLowerCase(),
        name,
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
  personal = spaces.find((s) => s.code === "personal")?.id ?? 0;
  const calella = spaces.find((s) => s.code === "calella")?.id ?? 0;

  const people = await db
    .insert(users)
    .values(
      await Promise.all(
        ["tots@exemple.cat", "un@exemple.cat"].map(async (email) => ({
          email,
          fullName: email,
          passwordHash: await hashPassword(PASSWORD),
          isAdmin: false,
          isActive: true,
        })),
      ),
    )
    .returning();
  const idOf = (email: string) => people.find((p) => p.email === email)?.id ?? 0;
  await db.insert(userLedgerPermissions).values([
    { userId: idOf("tots@exemple.cat"), ledgerId: personal, role: "editor" },
    { userId: idOf("tots@exemple.cat"), ledgerId: calella, role: "viewer" },
    { userId: idOf("un@exemple.cat"), ledgerId: personal, role: "viewer" },
  ]);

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
  const made = await db
    .insert(accounts)
    .values(
      (
        [
          ["Compte Corrent", personal],
          ["Compte Guardiola", personal],
          ["Compte Secret", calella],
        ] as const
      ).map(([name, ledgerId]) => ({
        connectionId: connection?.id ?? 0,
        ledgerId,
        ebAccountUid: name,
        name,
        product: "",
        iban: "",
        currency: "EUR",
        cashAccountType: "CACC",
        usage: "PRIV",
        isActive: true,
        raw: {},
      })),
    )
    .returning();
  const account = (name: string) => made.find((a) => a.name === name)?.id ?? 0;

  const category = async (name: string, parentId: number | null = null) => {
    const [row] = await db
      .insert(categories)
      .values({
        ledgerId: personal,
        name,
        slug: name,
        parentId,
        kind: "expense",
        color: "",
        icon: "",
        isSystem: false,
        position: 0,
      })
      .returning();
    return row?.id ?? 0;
  };
  transport = await category("Transport");
  const fuel = await category("Combustible", transport);
  const food = await category("Menjar");

  let n = 0;
  const row = (
    ledgerId: number,
    name: string,
    bookingDate: string,
    amount: string,
    extra: { group?: string; description?: string; categoryId?: number } = {},
  ) => ({
    accountId: account(name),
    ledgerId,
    dedupKey: `k${String(n++)}`,
    source: "manual" as const,
    bookingDate,
    amount,
    currency: "EUR",
    status: "booked" as const,
    description: extra.description ?? "Compra",
    normalizedDescription: "",
    counterparty: "",
    bankTransactionCode: "",
    categoryId: extra.categoryId ?? null,
    categorySource: "none" as const,
    transferGroupId: extra.group ?? null,
    needsReview: false,
    notes: "",
    tags: [],
    isExcluded: false,
    raw: {},
  });

  const day = `${year}-01-01`;
  const inserted = await db
    .insert(transactions)
    .values([
      row(personal, "Compte Corrent", day, "-150.00", { group: "dins" }),
      row(personal, "Compte Guardiola", day, "150.00", { group: "dins" }),
      row(personal, "Compte Corrent", day, "-100.00", { group: "fora" }),
      row(calella, "Compte Secret", day, "100.00", { group: "fora", description: "Clau" }),
      row(personal, "Compte Corrent", day, "-350.00", {
        description: "TRANSFERENCIA A MARIA GARCIA",
      }),
      // Two months before, two months now: transport doubles, food halves.
      row(personal, "Compte Corrent", "2020-01-10", "-100.00", { categoryId: fuel }),
      row(personal, "Compte Corrent", "2020-02-10", "-80.00", { categoryId: food }),
      row(personal, "Compte Corrent", "2020-03-10", "-150.00", { categoryId: fuel }),
      row(personal, "Compte Corrent", "2020-04-10", "-50.00", { categoryId: transport }),
      row(personal, "Compte Corrent", "2020-04-11", "-40.00", { categoryId: food }),
    ])
    .returning();
  crossLeg = inserted.find((t) => t.amount === "-100.00" && t.transferGroupId)?.id ?? 0;
  foreignLeg = inserted.find((t) => t.ledgerId === calella)?.id ?? 0;

  [both, one] = await Promise.all([signIn("tots@exemple.cat"), signIn("un@exemple.cat")]);
});

describe("Transferències", () => {
  test("a pair with both legs here is one line, and the count agrees", async () => {
    const html = await text(both, list);
    expect(html.match(/fragment\/traspas/g)).toHaveLength(2);
    expect(html).toContain("2 traspassos");
    expect(html).toContain("250,00");
    expect((await tabCounts(personal, `${year}-01-01`)).transfers).toBe(3);
  });

  test("a payment to somebody else is under its own heading", async () => {
    const html = await text(both, list);
    expect(html).toContain("A altres persones");
    expect(html).not.toContain("D'altres persones");
    expect(html).toContain("−350,00");
  });

  test("the other espai is named only to who can open it", async () => {
    const panel = `/e/personal/moviments/${String(crossLeg)}/fragment/traspas`;
    expect(await text(both, list)).toContain("Compte Secret");
    expect(await text(both, panel)).toContain("Clau");

    for (const html of [await text(one, list), await text(one, panel)]) {
      expect(html).toContain("Un altre compte");
      expect(html).not.toContain("Secret");
      expect(html).not.toContain("Calella");
      expect(html).not.toContain("Clau");
    }
  });

  test("a leg of another espai is a 404 from this one, and so is no transfer", async () => {
    const url = `/e/personal/moviments/${String(foreignLeg)}/fragment/traspas`;
    expect((await requestAs(both, url)).status).toBe(404);
  });

  test("a filter keeps the tab, and an account shows the pairs it is part of", async () => {
    const res = await requestAs(
      both,
      `/e/personal/moviments/fragment/taula?vista=transferencies&compte=999999`,
    );
    expect(res.headers.get("HX-Push-Url")).toContain("vista=transferencies");
    expect(await res.text()).toContain("Cap transferència");
  });
});

describe("Tots", () => {
  const all = "/e/personal/moviments/fragment/taula?periode=tot";
  const badge = />Traspàs<\/span>/g;

  test("a paired transfer is in the list, badged, and in its count and sum", async () => {
    const filters = transactionFiltersSchema.parse({ periode: "tot" });
    const shown = await listTransactions(personal, {
      ...listFilters(filters, todayLocal()),
      limit: 50,
      offset: 0,
    });
    expect(shown.items.map((item) => item.id)).toContain(crossLeg);
    const without = transactionFiltersSchema.parse({ periode: "tot", sense_traspassos: "1" });
    const fewer = await listTransactions(personal, {
      ...listFilters(without, todayLocal()),
      limit: 50,
      offset: 0,
    });
    // Two pairs inside the espai add up to nothing; the third left it.
    const paired = shown.items.filter((item) => item.transferGroupId !== null);
    expect(shown.total - fewer.total).toBe(paired.length);
    const moved = money(shown.totalAmount).minus(money(fewer.totalAmount));
    expect(moved.toFixed(2)).toBe("-100.00");
    expect((await tabCounts(personal)).all).toBe(shown.total);

    expect((await text(both, all)).match(badge)).toHaveLength(paired.length);
    expect(await text(both, `${all}&sense_traspassos=1`)).not.toMatch(badge);
  });

  test("the link from Informes opens the list its figure adds up", async () => {
    const html = await text(
      one,
      `/e/personal/informes?tab=categories&des=2020-03-01&fins=2020-04-30&categoria=${String(transport)}`,
    );
    expect(html).toContain("sense_traspassos=1");
  });
});

describe("Informes › Categories", () => {
  const now: [string, string] = ["2020-03-01", "2020-04-30"];
  const before: [string, string] = ["2020-01-01", "2020-02-29"];

  test("the change is between monthly averages, with subcategories inside the parent", async () => {
    const trends = await categoryTrends(personal, now, before, true);
    expect(trends.months).toEqual(["2020-03", "2020-04"]);
    expect(trends.categories).toMatchObject([
      {
        name: "Transport",
        monthly: ["150.00", "50.00"],
        perMonth: "100.00",
        previousPerMonth: "50.00",
        change: "50.00",
        parts: [
          { name: "Combustible", amount: "150.00" },
          { name: "Sense subcategoria", amount: "50.00" },
        ],
      },
      { name: "Menjar", perMonth: "20.00", change: "-20.00", parts: [] },
    ]);
    expect(trends).toMatchObject({ perMonth: "120.00", change: "30.00", total: "240.00" });
  });

  test("a history that starts later compares nothing", async () => {
    const trends = await categoryTrends(personal, before, ["2019-11-01", "2019-12-31"], true);
    expect(trends.change).toBeNull();
    expect(trends.categories.map((category) => category.change)).toEqual([null, null]);
  });

  test("the page says what went up and opens the category asked for", async () => {
    const query = "tab=categories&des=2020-03-01&fins=2020-04-30";
    const html = await text(one, `/e/personal/informes?${query}`);
    // 61 days back from March the first is before the history.
    expect(html).toContain("Transport és el que més pesa");
    expect(html).not.toContain("is-triada");

    const opened = await text(
      one,
      `/e/personal/informes?${query}&categoria=${String(transport)}`,
    );
    expect(opened).toContain("is-triada");
    expect(opened).toContain("Combustible");
  });

  test("a period with nothing in it says so", async () => {
    const month = `${addMonths(todayLocal().slice(0, 7), 24)}-01`;
    const html = await text(
      one,
      `/e/personal/informes/fragment/contingut?tab=categories&sentit=ingressos&des=${month}&fins=${month}`,
    );
    expect(html).toContain("No hi ha ingressos");
  });
});

describe("Informes › the money diagram", () => {
  const days = `criteri=dates&des=${year}-01-01&fins=${year}-01-31`;

  test("what goes to another espai is a way out that never says which", async () => {
    const html = await text(both, `/e/personal/informes?${days}&sortida=espai`);
    expect(html).toContain("Un altre espai");
    expect(html).toContain('<aside class="flux-detall" aria-label="Un altre espai"');
    expect(html).toContain("vista=transferencies");
    const card = html.slice(html.indexOf("flux-targeta"), html.indexOf("</aside>"));
    for (const secret of ["Calella", "Compte Secret", "Clau"]) {
      expect(card).not.toContain(secret);
    }
  });

  test("a hidden concept is not in the detail either", async () => {
    await db
      .update(transactions)
      .set({ displayDescription: "Regal" })
      .where(eq(transactions.amount, "-350.00"));
    const html = await text(one, `/e/personal/informes?${days}&sortida=0`);
    await db
      .update(transactions)
      .set({ displayDescription: null })
      .where(eq(transactions.amount, "-350.00"));
    const card = html.slice(html.indexOf("flux-targeta"), html.indexOf("</aside>"));
    expect(card).toContain("Regal");
    expect(card.toUpperCase()).not.toContain("MARIA");
  });

  test("opening a way out leaves it in the address, with the period", async () => {
    const query = `des=${year}-01-01&fins=${year}-01-31&criteri=dates&sortida=espai`;
    const res = await requestAs(one, `/e/personal/informes/fragment/contingut?${query}`);
    expect(res.headers.get("HX-Push-Url")).toBe(`/e/personal/informes?${query}`);
  });
});
