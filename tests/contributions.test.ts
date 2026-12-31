/**
 * What crosses every month from one workspace to another.
 *
 * It is neither income nor spending, so Informes leaves it out. But the
 * workspace that receives it lives on it, and the one that sends it does not
 * have it any more: the forecast of both has to know.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq, isNotNull } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  balances,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringOccurrences,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
  type Ledger,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { money } from "../src/lib/money.ts";
import { addDays, todayLocal } from "../src/lib/time.ts";
import { arrivalCandidates } from "../src/services/alert-inbox.ts";
import { buildForecast } from "../src/services/forecast.ts";
import {
  checkMissingBills,
  confirmSeries,
  detectRecurring,
  dismissSeries,
} from "../src/services/recurring.ts";
import { listSeries } from "../src/services/recurring-list.ts";
import { incomeAndExpenses } from "../src/services/reports.ts";
import { seedCategories } from "../src/services/seed.ts";
import { detectTransfers } from "../src/services/transfers.ts";
import { PASSWORD, requestAs, signIn } from "./helpers.ts";

interface Espai {
  ledger: Ledger;
  accountId: number;
}

const today = todayLocal();
let payer: Espai;
let receiver: Espai;
let third: Espai;
let connectionId = 0;
let key = 0;

async function espai(code: string, name: string): Promise<Espai> {
  const [ledger] = await db
    .insert(ledgers)
    .values({
      code,
      name,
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
  if (!ledger) throw new Error("no espai");
  await seedCategories(ledger.id);
  const [account] = await db
    .insert(accounts)
    .values({
      connectionId,
      ledgerId: ledger.id,
      ebAccountUid: `uid-${code}`,
      name: code,
      product: "",
      iban: "ES00",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  const accountId = account?.id ?? 0;
  await db.insert(balances).values({
    accountId,
    balanceType: "CLBD",
    amount: "1000.00",
    currency: "EUR",
    referenceDate: today,
    fetchedAt: new Date(),
  });
  return { ledger, accountId };
}

async function movement(
  where: Espai,
  day: string,
  amount: string,
  categoryId: number | null = null,
): Promise<number> {
  key += 1;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: where.accountId,
      ledgerId: where.ledger.id,
      dedupKey: `k${key}`,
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
      categoryId,
      categorySource: categoryId === null ? "none" : "user",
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

/** The same amount leaves one espai and reaches the other, some days ago. */
async function transfer(from: Espai, to: Espai, amount: string, daysAgo: number) {
  await movement(from, addDays(today, -daysAgo), `-${amount}`);
  await movement(to, addDays(today, -daysAgo), amount);
}

async function analyse() {
  for (const { ledger } of [payer, receiver, third]) await detectTransfers(ledger.id);
  for (const { ledger } of [payer, receiver, third]) await detectRecurring(ledger.id);
}

async function confirmAll({ ledger }: Espai) {
  for (const series of await listSeries(ledger.id, { statuses: ["suggested"] })) {
    await confirmSeries(series.id, { cadence: "monthly", amountMode: "exact" });
  }
}

const finalBalance = async ({ ledger }: Espai) =>
  (await buildForecast(ledger, 30, today)).finalBalance;

beforeEach(async () => {
  await db.delete(recurringOccurrences);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(alerts);
  await db.delete(merchants);
  await db.delete(balances);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);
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
  connectionId = connection?.id ?? 0;
  payer = await espai("personal", "Personal");
  receiver = await espai("pardals", "Pardals");
  third = await espai("calella", "Calella");
});

describe("a monthly transfer between two espais", () => {
  test("once confirmed, it comes in on one forecast and goes out on the other", async () => {
    for (const daysAgo of [80, 50, 20]) await transfer(payer, receiver, "600.00", daysAgo);
    await analyse();
    expect(await finalBalance(receiver)).toBe("1000.00");

    await confirmAll(payer);
    await confirmAll(receiver);
    expect(await finalBalance(receiver)).toBe("1600.00");
    expect(await finalBalance(payer)).toBe("400.00");
  });

  test("Informes still leaves it out", async () => {
    for (const daysAgo of [80, 50, 20]) await transfer(payer, receiver, "600.00", daysAgo);
    await analyse();
    await confirmAll(receiver);

    const { income, expenses } = await incomeAndExpenses([receiver.ledger.id], null, null);
    expect(money(income).isZero()).toBe(true);
    expect(money(expenses).isZero()).toBe(true);
  });

  test("two espais paid from the same one are two series", async () => {
    for (const daysAgo of [80, 50, 20]) {
      await transfer(payer, receiver, "600.00", daysAgo);
      await transfer(payer, third, "150.00", daysAgo - 9);
    }
    await analyse();

    const amounts = (await listSeries(payer.ledger.id)).map((s) => s.expectedAmount);
    expect(amounts.toSorted()).toEqual(["-150.00", "-600.00"]);
  });

  test("between accounts of the same espai there is nothing to expect", async () => {
    const [saving] = await db
      .insert(accounts)
      .values({
        connectionId,
        ledgerId: payer.ledger.id,
        ebAccountUid: "uid-estalvi",
        name: "Estalvi",
        product: "",
        iban: "ES00",
        currency: "EUR",
        cashAccountType: "CACC",
        usage: "PRIV",
        isActive: true,
        raw: {},
      })
      .returning();
    const own = { ledger: payer.ledger, accountId: saving?.id ?? 0 };
    for (const daysAgo of [80, 50, 20]) await transfer(payer, own, "200.00", daysAgo);
    await analyse();

    expect(await listSeries(payer.ledger.id)).toEqual([]);
  });

  test("the page never says which espai it is", async () => {
    for (const daysAgo of [80, 50, 20]) await transfer(payer, receiver, "600.00", daysAgo);
    await analyse();
    const [user] = await db
      .insert(users)
      .values({
        email: "parella@exemple.cat",
        fullName: "Parella",
        passwordHash: await hashPassword(PASSWORD),
        isAdmin: false,
        isActive: true,
      })
      .returning();
    await db
      .insert(userLedgerPermissions)
      .values({ userId: user?.id ?? 0, ledgerId: receiver.ledger.id, role: "editor" });

    const session = await signIn("parella@exemple.cat");
    const res = await requestAs(session, "/e/pardals/previsio/recurrents");
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain("Aportació d&#39;un altre espai");
    expect(body).not.toContain("Personal");
  });
});

describe("a series that was there before the transfers were paired", () => {
  async function incomeSeries(): Promise<number> {
    const [category] = await db
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.ledgerId, receiver.ledger.id),
          eq(categories.kind, "income"),
          isNotNull(categories.parentId),
        ),
      )
      .limit(1);
    for (const daysAgo of [80, 50, 20]) {
      await movement(receiver, addDays(today, -daysAgo), "600.00", category?.id ?? null);
    }
    await detectRecurring(receiver.ledger.id);
    const [series] = await listSeries(receiver.ledger.id);
    return series?.id ?? 0;
  }

  /** The other side arrives later, as when the second account is connected. */
  async function otherSide() {
    for (const daysAgo of [80, 50, 20]) {
      await movement(payer, addDays(today, -daysAgo), "-600.00");
    }
    await analyse();
  }

  test("goes on being the same one, and counts once", async () => {
    const id = await incomeSeries();
    await confirmSeries(id, { cadence: "monthly", amountMode: "exact" });
    await otherSide();

    const series = await listSeries(receiver.ledger.id);
    expect(series.map((s) => [s.id, s.status, s.isContribution])).toEqual([
      [id, "active", true],
    ]);
    expect(await finalBalance(receiver)).toBe("1600.00");
  });

  test("stays dismissed if somebody dismissed it", async () => {
    await dismissSeries(await incomeSeries());
    await otherSide();
    expect(await listSeries(receiver.ledger.id)).toEqual([]);
  });
});

describe("a contribution that does not come", () => {
  test("warns, and the late transfer can be chosen as the one", async () => {
    for (const daysAgo of [95, 65, 35]) await transfer(payer, receiver, "600.00", daysAgo);
    await analyse();
    await confirmAll(receiver);
    expect(await checkMissingBills(receiver.ledger.id, today)).toBe(1);

    await transfer(payer, receiver, "550.00", 1);
    await detectTransfers(payer.ledger.id);
    const [alert] = await db
      .select()
      .from(alerts)
      .where(eq(alerts.ledgerId, receiver.ledger.id));
    if (!alert) throw new Error("no alert");
    expect(alert.title).toContain("encara no consta l'aportació");
    const candidates = await arrivalCandidates(alert, receiver.ledger.id);
    expect(candidates.map((item) => item.amount)).toEqual(["550.00"]);
  });
});
