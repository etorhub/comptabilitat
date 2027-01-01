/**
 * Whether what comes into an espai pays for what it costs, and what each kind
 * of espai opens with.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  bankConnections,
  categories,
  ledgers,
  recurringOccurrences,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
  type Cadence,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { addMonths, todayLocal } from "../src/lib/time.ts";
import { coverage } from "../src/services/coverage.ts";
import { variableByNow } from "../src/services/reports.ts";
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

async function movement(day: string, amount: string, slug?: string): Promise<number> {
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
      description: "Aportacio mensual",
      normalizedDescription: "APORTACIO MENSUAL",
      counterparty: "",
      bankTransactionCode: "",
      merchantId: null,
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
  options: { charges?: number[]; next?: string; contribution?: boolean } = {},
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
      amountMode: "exact",
      intervalDays: 30,
      confidence: 1,
      occurrencesCount: 1,
      firstSeenDate: "2026-01-01",
      lastSeenDate: "2026-12-01",
      nextExpectedDate: options.next ?? null,
      status: "active",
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

const MONTHS = Array.from({ length: 12 }, (_, i) => addMonths("2025-12", i));

describe("coverage", () => {
  test("a bill of once a year weighs a twelfth every month", async () => {
    await movement("2025-11-20", "-999.00");
    const monthly = [];
    for (const month of MONTHS) monthly.push(await movement(`${month}-05`, "-100.00"));
    const yearly = await movement("2026-06-15", "-600.00");
    await movement("2026-03-03", "-120.00");
    await movement("2026-12-02", "-5000.00");
    await series("Comunitat", "monthly", "-100.00", { charges: monthly });
    await series("IBI", "annual", "-600.00", { charges: [yearly] });
    await series("Parella", "monthly", "90.00", { next: "2026-12-20" });
    await series("Aportació", "monthly", "50.00", { next: "2026-12-01", contribution: true });

    expect(await coverage(ledgerId, "400.00", TODAY)).toMatchObject({
      months: 12,
      income: "140.00",
      cost: "160.00",
      yearlyBills: "50.00",
      gap: "-20.00",
      recommended: "160.00",
      cushion: 2.5,
      inflows: [
        { label: "Parella", isContribution: false, thisMonth: { state: "due" } },
        { isContribution: true, thisMonth: { state: "late" } },
      ],
    });
  });

  test("the cost is the same, group by group", async () => {
    await movement("2026-10-20", "-10.00");
    await movement("2026-11-03", "-300.00", "alimentacio-supermercat");
    await movement("2026-11-04", "-50.00", "alimentacio");
    await movement("2026-11-05", "-80.00", "habitatge-comunitat");
    await movement("2026-11-06", "-20.00");
    const { cost, outlets } = await coverage(ledgerId, "0.00", TODAY);
    expect(cost).toBe("450.00");
    expect(outlets.map(({ name, amount }) => [name, amount])).toEqual([
      [expect.stringContaining("Alimentaci"), "350.00"],
      ["Habitatge", "80.00"],
      ["Sense classificar", "20.00"],
    ]);
  });

  test("a way out opens what it is made of, by the month", async () => {
    await movement("2026-09-20", "-10.00");
    await movement("2026-10-03", "-300.00", "alimentacio-supermercat");
    await movement("2026-11-03", "-100.00", "alimentacio-supermercat");
    const { outlets } = await coverage(ledgerId, "0.00", TODAY);
    expect(outlets[0]?.concepts).toMatchObject([{ amount: "200.00", movements: 2 }]);
  });

  test("income of any cadence counts by the month", async () => {
    await movement("2026-10-20", "-10.00");
    await series("Lloguer", "quarterly", "300.00");
    await series("Setmanal", "weekly", "12.00");
    expect((await coverage(ledgerId, "0.00", TODAY)).income).toBe("152.00");
  });

  test("the month an account starts in is not a whole one", async () => {
    await movement("2026-10-28", "-10.00");
    await movement("2026-11-03", "-300.00");
    expect(await coverage(ledgerId, "0.00", TODAY)).toMatchObject({
      months: 1,
      cost: "300.00",
      cushion: 0,
    });
  });

  test("with nothing behind it, it does not say anything", async () => {
    await movement("2026-12-01", "-300.00");
    expect(await coverage(ledgerId, "100.00", TODAY)).toMatchObject({
      months: 0,
      cost: "0.00",
      cushion: null,
    });
  });
});

describe("variable spending by now", () => {
  test("compares the same days, and leaves the fixed bills out", async () => {
    await movement("2026-10-05", "-40.00", "alimentacio-supermercat");
    await movement("2026-10-25", "-400.00", "alimentacio-supermercat");
    await movement("2026-11-10", "-20.00", "alimentacio-supermercat");
    await movement("2026-12-04", "-75.00", "alimentacio-supermercat");
    const bill = await movement("2026-12-05", "-60.00", "habitatge-comunitat");
    await series("Comunitat", "monthly", "-60.00", { charges: [bill] });

    const now = await variableByNow(ledgerId, TODAY);
    expect(now).toMatchObject({ amount: "75.00", usual: "30.00" });
    expect(now.categories).toHaveLength(1);
    expect(now.categories[0]).toMatchObject({ amount: "75.00", usual: "30.00" });
  });

  test("has no usual figure in the first month", async () => {
    await movement("2026-12-04", "-75.00");
    expect(await variableByNow(ledgerId, TODAY)).toMatchObject({
      amount: "75.00",
      usual: null,
    });
  });
});

describe("the Resum of each kind", () => {
  test("one asks if it is enough and never names the other espai", async () => {
    const [user] = await db
      .insert(users)
      .values({
        email: "mira@exemple.cat",
        fullName: "",
        passwordHash: await hashPassword(PASSWORD),
        isActive: true,
        isAdmin: false,
      })
      .returning();
    await db
      .insert(userLedgerPermissions)
      .values({ userId: user?.id ?? 0, ledgerId, role: "viewer" });
    const session = await signIn("mira@exemple.cat");
    const resum = async () => (await requestAs(session, "/e/pis")).text();

    expect(await resum()).toContain("Encara és aviat");

    const month = addMonths(todayLocal().slice(0, 7), -1);
    await movement(`${addMonths(month, -1)}-15`, "-1.00");
    await movement(`${month}-15`, "-300.00");
    expect(await resum()).toContain("confirma a");

    await series("Traspàs de Casa", "monthly", "200.00", {
      contribution: true,
      next: todayLocal(),
    });
    const short = await resum();
    expect(short).toMatch(/Falten uns 100\s€ al mes/);
    expect(short).toContain("Un altre espai");
    expect(short).toContain("on van els diners");
    expect(short).toMatch(/100,00\s€ del saldo/);
    expect(short).not.toContain("nòmina");

    await db.update(ledgers).set({ kind: "personal" }).where(eq(ledgers.id, ledgerId));
    const own = await resum();
    expect(own).toContain("Despesa variable");
    expect(own).not.toContain("on van els diners");
  });
});
