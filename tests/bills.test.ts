/**
 * Rebuts: the state of each bill of a month, the year that comes, and who may
 * turn a new bill into a recurrent.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringOccurrences,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
  type Cadence,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { addDays, todayLocal } from "../src/lib/time.ts";
import { billsCalendar, monthBills } from "../src/services/bills.ts";
import { seedCategories } from "../src/services/seed.ts";
import { PASSWORD, requestAs, signIn } from "./helpers.ts";

const TODAY = "2026-12-10";
let ledgerId = 0;
let accountId = 0;
let key = 0;

beforeEach(async () => {
  for (const table of [
    recurringOccurrences,
    recurringSeries,
    transactions,
    accounts,
    bankConnections,
    userLedgerPermissions,
    users,
    ledgers,
  ]) {
    await db.delete(table);
  }
  const [ledger] = await db
    .insert(ledgers)
    .values({
      code: "pis",
      name: "Pis",
      description: "",
      currency: "EUR",
      color: "#c2410c",
      colorUi: espaiUi("#c2410c"),
      overdraftThreshold: "0.00",
      position: 0,
      isActive: true,
      alertRecipients: [],
      kind: "expenses",
    })
    .returning();
  ledgerId = ledger?.id ?? 0;
  await seedCategories(ledgerId);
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
      ledgerId,
      ebAccountUid: "uid-pis",
      name: "pis",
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

async function category(slug: string): Promise<number> {
  const [row] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.ledgerId, ledgerId), eq(categories.slug, slug)));
  return row?.id ?? 0;
}

async function movement(
  day: string,
  amount: string,
  slug?: string,
  payee?: { id: number; text: string },
): Promise<number> {
  key += 1;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: accountId,
      ledgerId: ledgerId,
      dedupKey: `c${key}`,
      source: "manual",
      bookingDate: day,
      amount,
      currency: "EUR",
      status: "booked",
      description: payee?.text ?? "COMPRA",
      normalizedDescription: "APORTACIO MENSUAL",
      counterparty: "",
      bankTransactionCode: "",
      merchantId: payee?.id ?? null,
      categoryId: slug ? await category(slug) : null,
      categorySource: slug === undefined ? "none" : "user",
      needsReview: false,
      transferGroupId: null,
      notes: "",
      tags: [],
      isExcluded: false,
      raw: {},
    })
    .returning();
  return row?.id ?? 0;
}

async function series(
  label: string,
  cadence: Cadence,
  amount: string,
  options: {
    charges?: number[];
    next?: string;
    contribution?: boolean;
    mode?: "exact" | "average";
    status?: "active" | "suggested";
  } = {},
): Promise<void> {
  key += 1;
  const [row] = await db
    .insert(recurringSeries)
    .values({
      ledgerId,
      signature: options.contribution ? `t|e999${key}|in` : `s${key}`,
      label,
      categoryId: await category("habitatge-comunitat"),
      cadence,
      expectedAmount: amount,
      amountTolerance: "0.00",
      amountMode: options.mode ?? "exact",
      intervalDays: cadence === "annual" ? 365 : 30,
      confidence: 1,
      occurrencesCount: 1,
      firstSeenDate: "2026-01-01",
      lastSeenDate: "2026-12-01",
      nextExpectedDate: options.next ?? null,
      status: options.status ?? "active",
      includeInForecast: true,
    })
    .returning();
  for (const transactionId of options.charges ?? []) {
    await db.insert(recurringOccurrences).values({
      seriesId: row?.id ?? 0,
      transactionId,
      occurredOn: "2026-01-01",
      amount,
    });
  }
}

async function company(name: string): Promise<{ id: number; text: string }> {
  const [row] = await db
    .insert(merchants)
    .values({
      ledgerId,
      normalizedName: name,
      displayName: name,
      defaultCategoryId: null,
      categorySource: "none",
      isConfirmed: false,
      transactionCount: 0,
      lastSeenAt: null,
    })
    .returning();
  return { id: row?.id ?? 0, text: `RECIBO ${name}` };
}

const byName = async (today = TODAY, month?: string) => {
  const view = await monthBills(ledgerId, today, month);
  return Object.fromEntries(view.bills.map((bill) => [bill.name, bill]));
};

describe("the bills of a month", () => {
  test("each one says where it stands", async () => {
    await movement("2026-01-10", "-1.00");
    const internet = [
      await movement("2026-11-03", "-39.90"),
      await movement("2026-12-03", "-39.90"),
    ];
    const insurance = [
      await movement("2026-11-08", "-50.00"),
      await movement("2026-12-08", "-60.00"),
    ];
    const gas = [
      await movement("2026-10-05", "-60.00"),
      await movement("2026-11-05", "-70.00"),
      await movement("2026-12-05", "-78.00"),
    ];
    await series("Internet", "monthly", "-39.90", { charges: internet, next: "2027-01-03" });
    await series("Pòlissa", "monthly", "-60.00", { charges: insurance, next: "2027-01-08" });
    await series("Gas", "monthly", "-69.00", {
      charges: gas,
      next: "2027-01-05",
      mode: "average",
    });
    await series("Comunitat", "monthly", "-45.00", { next: "2026-12-01" });
    await series("Quota", "monthly", "-10.00", { next: "2026-12-08" });
    await series("Aigua", "monthly", "-42.00", { next: "2026-12-18" });
    await series("Aportació", "monthly", "-300.00", { next: "2026-12-18", contribution: true });
    await series("Per confirmar", "monthly", "-9.00", {
      next: "2026-12-18",
      status: "suggested",
    });

    const view = await monthBills(ledgerId, TODAY);
    expect(view.bills.map((bill) => [bill.name, bill.state])).toEqual([
      ["Comunitat", "missing"],
      ["Pòlissa", "changed"],
      ["Internet", "arrived"],
      ["Gas", "arrived"],
      ["Quota", "pending"],
      ["Aigua", "pending"],
    ]);
    expect(view).toMatchObject({ arrived: 3, charged: "177.90", proposals: 1 });
    expect(view.bills[0]).toMatchObject({ daysLate: 9, expected: "45.00", amount: null });
    // Against what it cost before, not against the price it has now.
    expect(view.bills[1]).toMatchObject({ expected: "50.00", amount: "60.00" });
  });

  test("a late bill of last month is still missing this one, and a past month awaits nothing", async () => {
    await movement("2026-01-10", "-1.00");
    await series("Comunitat", "monthly", "-45.00", { next: "2026-11-28" });
    const view = await monthBills(ledgerId, TODAY);
    expect(view.bills.map(({ day, state }) => [day, state])).toEqual([
      ["2026-11-28", "missing"],
      ["2026-12-28", "pending"],
    ]);
    expect((await monthBills(ledgerId, TODAY, "2026-11")).bills).toEqual([]);
  });

  test("the months go from the first movement to this one", async () => {
    await movement("2026-11-10", "-1.00");
    expect(await monthBills(ledgerId, TODAY)).toMatchObject({
      previous: "2026-11",
      next: null,
    });
    expect(await monthBills(ledgerId, TODAY, "2026-11")).toMatchObject({
      previous: null,
      next: "2026-12",
    });
    expect((await monthBills(ledgerId, TODAY, "2020-01")).month).toBe("2026-12");
  });

  test("new is a direct debit of a company that had never charged here", async () => {
    await movement("2026-06-10", "-1.00");
    const [alarm, known, shop] = [
      await company("ALARMA"),
      await company("CONEGUDA"),
      await company("BOTIGA"),
    ];
    await movement("2026-07-01", "-5.00", undefined, known);
    await movement("2026-12-02", "-5.00", undefined, known);
    await movement("2026-12-03", "-9.00", undefined, { ...shop, text: "COMPRA BOTIGA" });
    await movement("2026-12-09", "-32.00", undefined, alarm);
    const bills = await byName();
    expect(Object.keys(bills)).toEqual(["ALARMA"]);
    expect(bills.ALARMA).toMatchObject({ state: "new", expected: null, canBeFixed: false });
  });

  test("with a short history nothing is called new", async () => {
    await movement("2026-11-20", "-1.00");
    await movement("2026-12-09", "-32.00", undefined, await company("ALARMA"));
    expect(await byName()).toEqual({});
  });
});

test("the next twelve months say which bills come once a year", async () => {
  await series("Internet", "monthly", "-40.00", { next: "2027-01-03" });
  await series("IBI", "annual", "-486.00", { next: "2027-06-15" });
  await series("Aportació", "monthly", "-300.00", { next: "2027-01-02", contribution: true });
  await series("Parella", "monthly", "240.00", { next: "2027-01-02" });

  const { months, yearly } = await billsCalendar(ledgerId, TODAY);
  expect([months[0]?.month, months.at(-1)?.month]).toEqual(["2027-01", "2027-12"]);
  expect(months[0]).toMatchObject({ frequent: "40.00", yearly: "0.00" });
  expect(months[5]).toMatchObject({ yearly: "486.00" });
  expect(yearly).toEqual([{ name: "IBI", day: "2027-06-15", amount: "486.00" }]);
});

describe("the page", () => {
  async function member(role: "viewer" | "editor") {
    const email = `${role}@exemple.cat`;
    const [user] = await db
      .insert(users)
      .values({
        email,
        fullName: "",
        passwordHash: await hashPassword(PASSWORD),
        isActive: true,
        isAdmin: true,
      })
      .returning();
    await db.insert(userLedgerPermissions).values({ userId: user?.id ?? 0, ledgerId, role });
    return signIn(email);
  }

  test("a new bill becomes a recurrent, once, and only for who can classify", async () => {
    const today = todayLocal();
    await movement(addDays(today, -200), "-1.00");
    const alarm = await company("ALARMA");
    const id = await movement(today, "-32.00", "habitatge-comunitat", alarm);
    const fix = `/e/pis/rebuts/${id}/fix`;
    const viewer = await member("viewer");
    expect(await (await requestAs(viewer, "/e/pis/rebuts")).text()).not.toContain(fix);
    expect((await requestAs(viewer, fix, { method: "POST" })).status).toBe(403);
    expect(await db.select().from(recurringSeries)).toHaveLength(0);

    const editor = await member("editor");
    expect(await (await requestAs(editor, "/e/pis/rebuts")).text()).toContain(fix);
    const done = await requestAs(editor, fix, { method: "POST" });
    expect(done.status).toBe(200);
    const text = await done.text();
    expect(text).toContain('id="rebuts-mes"');
    expect(text).not.toContain(fix);
    expect(await db.select().from(recurringSeries)).toMatchObject([
      { label: "ALARMA", status: "active", cadence: "monthly", expectedAmount: "-32.00" },
    ]);
    expect((await requestAs(editor, fix, { method: "POST" })).status).toBe(409);
  });

  test("a movement of another espai is not there", async () => {
    const editor = await member("editor");
    expect(
      (await requestAs(editor, "/e/pis/rebuts/999999/fix", { method: "POST" })).status,
    ).toBe(404);
  });

  test("a personal espai has no Rebuts, in the menu nor behind the address", async () => {
    const session = await member("editor");
    expect(await (await requestAs(session, "/e/pis")).text()).toContain('href="/e/pis/rebuts"');
    await db.update(ledgers).set({ kind: "personal" }).where(eq(ledgers.id, ledgerId));
    expect((await requestAs(session, "/e/pis/rebuts")).status).toBe(404);
    expect(await (await requestAs(session, "/e/pis")).text()).not.toContain("/e/pis/rebuts");
  });
});
