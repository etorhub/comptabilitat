/**
 * An unexpected expense and the money that pays for it: what the link takes
 * out of income and spending, and what it must never touch.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  bankConnections,
  categories,
  expenseCovers,
  ledgers,
  recurringOccurrences,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { addDays } from "../src/lib/time.ts";
import { moveAccountToWorkspace } from "../src/services/accounts.ts";
import { workspaceBalance } from "../src/services/balances.ts";
import { addCover, coversOf, moveCovers } from "../src/services/covers.ts";
import { coverage } from "../src/services/coverage.ts";
import {
  categoryBreakdown,
  incomeAndExpenses,
  monthlySeries,
  transferSummary,
  variableSpendRate,
} from "../src/services/reports.ts";
import { moneyFlow } from "../src/services/money-flow.ts";
import { savingsView, setGoal } from "../src/services/savings.ts";
import { seedCategories } from "../src/services/seed.ts";
import { transactionInWorkspace } from "../src/services/transactions.ts";
import { PASSWORD, requestAs, signIn } from "./helpers.ts";

const TODAY = "2026-12-10";
let pis = 0;
let home = 0;
let pisAccount = 0;
let homeAccount = 0;
let key = 0;

async function espai(code: string): Promise<[number, number]> {
  const [ledger] = await db
    .insert(ledgers)
    .values({
      code,
      name: code,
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
  const ledgerId = ledger?.id ?? 0;
  await seedCategories(ledgerId);
  return [ledgerId, await account(ledgerId, code)];
}

async function account(ledgerId: number, name: string): Promise<number> {
  const [connection] = await db
    .insert(bankConnections)
    .values({
      name,
      aspspName: "Banc",
      aspspCountry: "ES",
      psuType: "personal",
      status: "active",
      lastError: "",
    })
    .returning();
  const [row] = await db
    .insert(accounts)
    .values({
      connectionId: connection?.id ?? 0,
      ledgerId,
      ebAccountUid: `uid-${name}`,
      name,
      product: "",
      iban: "ES00",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  return row?.id ?? 0;
}

beforeEach(async () => {
  for (const table of [
    expenseCovers,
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
  [pis, pisAccount] = await espai("pis");
  [home, homeAccount] = await espai("casa");
});

async function move(
  ledgerId: number,
  accountId: number,
  day: string,
  amount: string,
  more: Partial<typeof transactions.$inferInsert> = {},
): Promise<number> {
  key += 1;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      ledgerId,
      dedupKey: `cover-${key}`,
      source: "enablebanking",
      bookingDate: day,
      amount,
      currency: "EUR",
      status: "booked",
      description: `MOVIMENT ${key}`,
      normalizedDescription: "",
      counterparty: "",
      bankTransactionCode: "",
      categorySource: "none",
      needsReview: false,
      notes: "",
      tags: [],
      isExcluded: false,
      raw: {},
      ...more,
    })
    .returning();
  return row?.id ?? 0;
}

/** Money from the other espai. Returns the leg that arrives. */
async function contribution(day: string, amount: string): Promise<number> {
  key += 1;
  const transferGroupId = `grup-${key}`;
  await move(home, homeAccount, day, `-${amount}`, { transferGroupId });
  return move(pis, pisAccount, day, amount, { transferGroupId });
}

const november = (ledgerId = pis) => incomeAndExpenses([ledgerId], "2026-11-01", "2026-11-30");

describe("what a link takes out of the figures", () => {
  test("a transfer from another espai covers the whole expense", async () => {
    await move(pis, pisAccount, "2026-11-05", "-480.00");
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const arrives = await contribution("2026-11-12", "600.00");
    const before = await workspaceBalance(pis);

    expect(await november()).toMatchObject({ income: "0.00", expenses: "1080.00" });
    expect(await addCover(pis, boiler, arrives, null)).toBe("600.00");

    expect(await november()).toMatchObject({ income: "0.00", expenses: "480.00" });
    const [month] = await monthlySeries([pis], "2026-11-01", "2026-11-30");
    expect(month).toMatchObject({ expenses: "480.00", covered: "600.00" });
    const parts = await categoryBreakdown([pis], "2026-11-01", "2026-11-30");
    expect(parts.map((part) => [part.amount, part.transactions])).toEqual([["480.00", 1]]);
    // What the transfer pays for is not told twice.
    expect((await transferSummary([pis], null, null)).traspassos).toBe("0.00");

    expect(await workspaceBalance(pis)).toEqual(before);
    expect((await transactionInWorkspace(boiler, pis)).amount).toBe("-600.00");
  });

  test("the espai that sends the money sees no change", async () => {
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const arrives = await contribution("2026-11-12", "600.00");
    const before = [await november(home), await transferSummary([home], null, null)];
    await addCover(pis, boiler, arrives, null);
    expect([await november(home), await transferSummary([home], null, null)]).toEqual(before);
  });

  test("the forecast's daily rate and the average cost leave it out", async () => {
    for (let month = 1; month <= 11; month += 1) {
      const day = `2026-${String(month).padStart(2, "0")}-05`;
      await move(pis, pisAccount, day, "-480.00");
    }
    await move(pis, pisAccount, "2025-11-20", "-480.00");
    await move(pis, pisAccount, "2025-12-05", "-480.00");
    const clean = [
      await variableSpendRate([pis], TODAY),
      (await coverage(pis, "0", TODAY)).cost,
    ];

    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const arrives = await contribution("2026-11-12", "600.00");
    expect((await coverage(pis, "0", TODAY)).cost).toBe("530.00");
    await addCover(pis, boiler, arrives, null);
    expect([
      await variableSpendRate([pis], TODAY),
      (await coverage(pis, "0", TODAY)).cost,
    ]).toEqual(clean);
  });

  test("the money flow and the cost by category add up to the same", async () => {
    await move(pis, pisAccount, "2026-09-05", "-10.00");
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const small = await move(pis, pisAccount, "2026-11-10", "-50.00");
    const arrives = await contribution("2026-11-12", "500.00");
    await addCover(pis, small, arrives, null);
    await addCover(pis, boiler, arrives, "400.00");

    const flow = await moneyFlow(pis, ["2026-11-01", "2026-11-30"], []);
    expect(flow).toMatchObject({ left: "-150.00", betweenEspais: "50.00" });
    expect(flow.outlets.map((one) => [one.amount, one.movements])).toEqual([["200.00", 1]]);
    const { cost, outlets } = await coverage(pis, "0", TODAY);
    // October and November.
    expect([cost, ...outlets.map((one) => one.amount)]).toEqual(["100.00", "100.00"]);
  });

  test("part of an expense, paid by income of another month", async () => {
    const boiler = await move(pis, pisAccount, "2026-10-10", "-600.00");
    const refund = await move(pis, pisAccount, "2026-11-12", "500.00");
    await addCover(pis, boiler, refund, "400.00");

    const october = await incomeAndExpenses([pis], "2026-10-01", "2026-10-31");
    expect(october).toMatchObject({ income: "0.00", expenses: "200.00" });
    // What is left over is still income.
    expect(await november()).toMatchObject({ income: "100.00", expenses: "0.00" });
  });

  test("Estalvi counts the month of the expense and nothing twice", async () => {
    await setGoal(pis, "10.00", TODAY);
    const boiler = await move(pis, pisAccount, "2026-12-02", "-600.00");
    const arrives = await contribution("2026-12-03", "700.00");
    const saved = async () => {
      const view = await savingsView(pis, TODAY);
      return view.kind === "none" ? null : view.saving;
    };
    expect(await saved()).toMatchObject({ variable: "600.00", saved: "100.00" });
    await addCover(pis, boiler, arrives, null);
    expect(await saved()).toMatchObject({
      variable: "0.00",
      transfers: "100.00",
      saved: "100.00",
    });
  });

  test("leaving the income out of the reports gives the expense back", async () => {
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const refund = await move(pis, pisAccount, "2026-11-12", "600.00");
    await addCover(pis, boiler, refund, null);
    await db.update(transactions).set({ isExcluded: true }).where(eq(transactions.id, refund));
    expect(await november()).toMatchObject({ income: "0.00", expenses: "600.00" });
  });
});

describe("what can be linked", () => {
  const refused = (link: Promise<unknown>) =>
    expect(link).rejects.toMatchObject({ status: 422 });

  test("never more than either of the two has", async () => {
    const one = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const two = await move(pis, pisAccount, "2026-11-11", "-600.00");
    const refund = await move(pis, pisAccount, "2026-11-12", "700.00");
    await refused(addCover(pis, one, refund, "650.00"));
    await addCover(pis, one, refund, null);
    await refused(addCover(pis, one, refund, null));
    await refused(addCover(pis, two, refund, "150.00"));
    expect(await addCover(pis, two, refund, null)).toBe("100.00");
  });

  test("two at once do not give out the same money", async () => {
    const one = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const two = await move(pis, pisAccount, "2026-11-11", "-600.00");
    const refund = await move(pis, pisAccount, "2026-11-12", "600.00");
    const results = await Promise.allSettled([
      addCover(pis, one, refund, null),
      addCover(pis, two, refund, null),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  });

  test("not a confirmed income, nor a transfer inside the espai, nor another espai's", async () => {
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const fixed = await move(pis, pisAccount, "2026-11-01", "500.00");
    const [category] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.ledgerId, pis));
    const [series] = await db
      .insert(recurringSeries)
      .values({
        ledgerId: pis,
        label: "Aportació",
        signature: "fixa",
        cadence: "monthly",
        intervalDays: 30,
        expectedAmount: "500.00",
        amountTolerance: "1.00",
        amountMode: "average",
        status: "active",
        lastSeenDate: "2026-11-01",
        includeInForecast: true,
        categoryId: category?.id ?? 0,
        firstSeenDate: "2026-11-01",
        occurrencesCount: 1,
        confidence: 1,
      })
      .returning();
    await db.insert(recurringOccurrences).values({
      seriesId: series?.id ?? 0,
      transactionId: fixed,
      occurredOn: "2026-11-01",
      amount: "500.00",
    });
    const second = await account(pis, "segon");
    await move(pis, second, "2026-11-02", "-50.00", { transferGroupId: "dins" });
    const inside = await move(pis, pisAccount, "2026-11-02", "50.00", {
      transferGroupId: "dins",
    });
    const elsewhere = await move(home, homeAccount, "2026-11-03", "600.00");
    const good = await move(pis, pisAccount, "2026-11-04", "10.00");

    for (const id of [fixed, inside, elsewhere, boiler]) {
      await refused(addCover(pis, boiler, id, null));
    }
    const { options } = await coversOf(pis, await transactionInWorkspace(boiler, pis), true);
    expect(options.map(({ movement }) => movement.id)).toEqual([good]);
  });
});

describe("when the movements change hands", () => {
  test("moving an account drops the links with the accounts that stay", async () => {
    const second = await account(pis, "segon");
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const same = await move(pis, pisAccount, "2026-11-11", "100.00");
    const other = await move(pis, second, "2026-11-12", "500.00");
    await addCover(pis, boiler, same, null);
    await addCover(pis, boiler, other, null);

    await moveAccountToWorkspace(pisAccount, home);
    const left = await db.select().from(expenseCovers);
    expect(left.map((row) => row.incomeId)).toEqual([same]);
  });

  test("a repeated movement hands its link to the copy that stays", async () => {
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const copy = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const refund = await move(pis, pisAccount, "2026-11-12", "600.00");
    await addCover(pis, copy, refund, null);
    await moveCovers(db, copy, boiler);
    expect(await db.select().from(expenseCovers)).toMatchObject([
      { expenseId: boiler, incomeId: refund, amount: "600.00" },
    ]);
  });
});

describe("the panel", () => {
  async function person(role: "viewer" | "editor") {
    const [user] = await db
      .insert(users)
      .values({
        email: `${role}@exemple.cat`,
        fullName: role,
        passwordHash: await hashPassword(PASSWORD),
        isActive: true,
        isAdmin: false,
      })
      .returning();
    await db
      .insert(userLedgerPermissions)
      .values({ userId: user?.id ?? 0, ledgerId: pis, role });
    return signIn(`${role}@exemple.cat`);
  }
  const post = (body: Record<string, string>) => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });

  test("links, shows it on both sides, and takes it away", async () => {
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const refund = await move(pis, pisAccount, addDays("2026-11-10", 2), "400.00");
    const session = await person("editor");
    const url = `/e/pis/moviments/${boiler}`;
    const ask = async (path: string) => (await requestAs(session, path)).text();
    expect(await ask(`${url}/fragment/detall`)).toContain("Diners que la cobreixen");

    const bad = await requestAs(
      session,
      `${url}/cobertures`,
      post({ ingres: String(refund), import_cobert: "500" }),
    );
    expect(bad.status).toBe(422);
    const again = await bad.text();
    expect(again).toContain('value="500"');
    expect(again).toContain("no arriba a aquest import");

    const nothing = await requestAs(session, `${url}/cobertures`, post({ ingres: "" }));
    expect(nothing.status).toBe(422);

    const good = await requestAs(
      session,
      `${url}/cobertures`,
      post({ ingres: String(refund), import_cobert: "" }),
    );
    expect(good.status).toBe(200);
    expect(await good.text()).toContain("Coberta: 400,00");
    expect(await ask(`/e/pis/moviments/${refund}/fragment/detall`)).toContain("Cobreix");

    const [link] = await db.select().from(expenseCovers);
    const gone = await requestAs(
      session,
      `${url}/cobertures/treure`,
      post({ cobertura: String(link?.id) }),
    );
    expect(gone.status).toBe(200);
    expect(await db.select().from(expenseCovers)).toHaveLength(0);
  });

  test("who can only look sees the link and cannot change it", async () => {
    const boiler = await move(pis, pisAccount, "2026-11-10", "-600.00");
    const arrives = await contribution("2026-11-12", "400.00");
    await addCover(pis, boiler, arrives, null);
    const session = await person("viewer");
    const url = `/e/pis/moviments/${boiler}`;
    const panel = await (await requestAs(session, `${url}/fragment/detall`)).text();
    expect(panel).toContain("Coberta per");
    expect(panel).toContain("un altre espai");
    expect(panel).not.toContain("casa");
    expect(panel).not.toContain("<form");
    const res = await requestAs(session, `${url}/cobertures`, post({ ingres: "1" }));
    expect(res.status).toBe(403);
  });

  test("a movement of another espai is a 404", async () => {
    const theirs = await move(home, homeAccount, "2026-11-10", "-600.00");
    const session = await person("editor");
    const res = await requestAs(
      session,
      `/e/pis/moviments/${theirs}/cobertures`,
      post({ ingres: "1" }),
    );
    expect(res.status).toBe(404);
  });
});
