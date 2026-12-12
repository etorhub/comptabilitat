/**
 * Balance forecast and overdraft alert.
 *
 * Confirmed schedules move the top of the range. The expected line also
 * subtracts the average daily variable spending of the last twelve complete
 * months, and the bottom of the range uses a higher rate. The overdraft alert
 * follows the expected line.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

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
  type Ledger,
} from "../src/db/schema/index.ts";
import { balanceSeries, monthlyBalanceChanges } from "../src/services/balances.ts";
import { checkOverdrafts, buildForecast, eventsExpected } from "../src/services/forecast.ts";
import { confirmSeries, detectRecurring } from "../src/services/recurring.ts";
import { incomeAndExpenses, monthlySeries } from "../src/services/reports.ts";
import { seedCategories } from "../src/services/seed.ts";
import { addDays, addMonths, todayLocal } from "../src/lib/time.ts";
import { money } from "../src/lib/money.ts";
import { espaiUi } from "../src/lib/espai-color.ts";

let workspace: Ledger;
let accountId = 0;

async function transaction(
  key: string,
  date: string,
  amount: string,
  extra: Partial<{
    transferGroupId: string;
    isExcluded: boolean;
    status: "booked" | "pending";
    categoryId: number | null;
    merchantId: number | null;
  }> = {},
) {
  const [t] = await db
    .insert(transactions)
    .values({
      accountId,
      ledgerId: workspace.id,
      dedupKey: key,
      source: "manual",
      bookingDate: date,
      amount: amount,
      currency: "EUR",
      status: extra.status ?? "booked",
      description: "M",
      normalizedDescription: "M",
      counterparty: "",
      bankTransactionCode: "",
      merchantId: extra.merchantId ?? null,
      categoryId: extra.categoryId ?? null,
      categorySource: extra.categoryId ? "user" : "none",
      needsReview: false,
      transferGroupId: extra.transferGroupId ?? null,
      notes: "",
      tags: [],
      isExcluded: extra.isExcluded ?? false,
      raw: {},
    })
    .returning();
  return t?.id ?? 0;
}

/** An active series in the forecast, without going through the detector. */
async function activeSeries(opts: {
  amount: string;
  intervalDays: number;
  nextExpectedDate: string;
  label?: string;
  categoryId: number;
  merchantId?: number | null;
}) {
  const [series] = await db
    .insert(recurringSeries)
    .values({
      ledgerId: workspace.id,
      signature: `c${opts.categoryId}|m${opts.merchantId ?? "-"}|out-test-${opts.label ?? opts.amount}`,
      label: opts.label ?? "Rebut previst",
      merchantId: opts.merchantId ?? null,
      categoryId: opts.categoryId,
      cadence: "monthly",
      expectedAmount: opts.amount,
      amountTolerance: "5.00",
      amountMode: "exact",
      intervalDays: opts.intervalDays,
      confidence: 1,
      occurrencesCount: 3,
      firstSeenDate: addDays(todayLocal(), -90),
      lastSeenDate: addDays(todayLocal(), -30),
      nextExpectedDate: opts.nextExpectedDate,
      status: "active",
      includeInForecast: true,
    })
    .returning();
  return series;
}

beforeEach(async () => {
  await db.delete(recurringOccurrences);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(alerts);
  await db.delete(balances);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(ledgers);

  const [createdOne] = await db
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
  workspace = createdOne as Ledger;
  await seedCategories(workspace.id);

  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "P",
      aspspName: "S",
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
      ledgerId: workspace.id,
      ebAccountUid: "uid-f",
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
  accountId = account?.id ?? 0;

  // Today's known balance.
  await db.insert(balances).values({
    accountId,
    balanceType: "CLBD",
    amount: "1000.00",
    currency: "EUR",
    referenceDate: todayLocal(),
    fetchedAt: new Date(),
  });
});

describe("balance history", () => {
  test("a stored snapshot wins over a duplicate transaction in the curve", async () => {
    const today = todayLocal();
    const yesterday = addDays(today, -1);
    const twoDaysAgo = addDays(today, -2);

    // Real movement: +500 yesterday. A duplicate of that income would drag
    // the day before into the red if the curve only subtracted transactions.
    await transaction("in-1", yesterday, "500.00");
    await transaction("in-1-dup", yesterday, "500.00");

    await db.insert(balances).values([
      {
        accountId,
        balanceType: "CLBD",
        amount: "500.00",
        currency: "EUR",
        referenceDate: twoDaysAgo,
        fetchedAt: new Date(),
      },
      {
        accountId,
        balanceType: "CLBD",
        amount: "1000.00",
        currency: "EUR",
        referenceDate: yesterday,
        fetchedAt: new Date(),
      },
    ]);

    const series = await balanceSeries([workspace.id], twoDaysAgo, today);
    const byDay = new Map(series.map((p) => [p.day, p.balance]));
    expect(byDay.get(today)).toBe("1000.00");
    expect(byDay.get(yesterday)).toBe("1000.00");
    expect(byDay.get(twoDaysAgo)).toBe("500.00");
  });
});

describe("the projection", () => {
  test("with no schedules and no variable spending, the line is flat at today's balance", async () => {
    const forecast = await buildForecast(workspace, 30);
    expect(forecast.points).toHaveLength(31);
    expect(Number(forecast.points[0]?.expected)).toBeCloseTo(1000, 1);
    expect(Number(forecast.points[30]?.expected)).toBeCloseTo(1000, 1);
    expect(forecast.dailySpend).toBe("0.00");
    expect(forecast.firstOverdraft).toBeNull();
    // Same width on the left (real) and the right (forecast), with today on both.
    expect(forecast.history.length).toBe(31);
    expect(forecast.history[forecast.history.length - 1]?.day).toBe(todayLocal());
    expect(Number(forecast.history[forecast.history.length - 1]?.balance)).toBeCloseTo(1000, 1);
  });

  test("with no residual expense, the range still reaches 25 € a day", async () => {
    const forecast = await buildForecast(workspace, 30);
    const last = forecast.points[30];

    expect(last?.high).toBe(last?.expected);
    expect(forecast.range.low).toBe("250.00");
    expect(forecast.range.high).toBe("1000.00");
  });

  test("a suggested series does not lower the balance; a confirmed one does", async () => {
    const [merchant] = await db
      .insert(merchants)
      .values({
        ledgerId: workspace.id,
        normalizedName: "NETFLIX",
        displayName: "Netflix",
        defaultCategoryId: null,
        categorySource: "none",
        isConfirmed: false,
        transactionCount: 3,
        lastSeenAt: addDays(todayLocal(), -30),
      })
      .returning();

    const [category] = await db
      .insert(categories)
      .values({
        ledgerId: workspace.id,
        parentId: null,
        slug: "subscripcions-test",
        name: "Subscripcions",
        kind: "expense",
        color: "#000000",
        icon: "",
        isSystem: false,
        position: 0,
      })
      .returning();

    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`n${i}`, addDays(today, -days), "-12.99", {
        categoryId: category?.id ?? 0,
        merchantId: merchant?.id ?? 0,
      });
    }

    await detectRecurring(workspace.id);

    const unconfirmed = await buildForecast(workspace, 40);
    expect(Number(unconfirmed.points[40]?.expected)).toBeCloseTo(1000, 1);

    const [proposal] = await db
      .select()
      .from(recurringSeries)
      .where(eq(recurringSeries.ledgerId, workspace.id));
    expect(proposal).toBeDefined();
    if (!proposal) throw new Error("calia una proposta");
    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });

    const withConfirm = await buildForecast(workspace, 40);
    expect(money(withConfirm.points[40]?.expected).lt(money("1000"))).toBe(true);
  });

  test("an active yearly series appears in the expected events", async () => {
    const [category] = await db
      .insert(categories)
      .values({
        ledgerId: workspace.id,
        parentId: null,
        slug: "asseguranca-anual",
        name: "Assegurança anual",
        kind: "expense",
        color: "#000000",
        icon: "",
        isSystem: false,
        position: 0,
      })
      .returning();

    await activeSeries({
      amount: "-450.00",
      intervalDays: 365,
      nextExpectedDate: addDays(todayLocal(), 20),
      label: "Assegurança casa",
      categoryId: category?.id ?? 0,
    });

    const horitzo = addDays(todayLocal(), 400);
    const events = await eventsExpected(workspace.id, horitzo);
    expect(events.some((e) => e.amount === "-450.00")).toBe(true);

    const forecast = await buildForecast(workspace, 400);
    const withBill = forecast.points.find((p) =>
      money(p.expected).lt(money(forecast.points[0]?.expected ?? "0")),
    );
    expect(withBill).toBeDefined();
  });
});

describe("the real line", () => {
  test("starts on the day before the first movement, at the opening balance", async () => {
    const today = todayLocal();
    await transaction("first", addDays(today, -5), "200.00");

    const { history } = await buildForecast(workspace, 30);

    expect(history[0]).toEqual({ day: addDays(today, -6), balance: "800.00" });
    expect(history.at(-1)).toEqual({ day: today, balance: "1000.00" });
  });
});

describe("variable spending", () => {
  test("slopes the expected line, leaves the top of the range flat, and slopes the bottom more", async () => {
    const today = todayLocal();
    const current = today.slice(0, 7);
    const amounts = [100, 100, 100, 100, 100, 100, 100, 100, 400, 400, 400, 400];
    for (let i = 0; i < amounts.length; i += 1) {
      const month = addMonths(current, -(12 - i));
      await transaction(`v${i}`, `${month}-15`, `-${amounts[i]}.00`);
    }

    const [category] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.ledgerId, workspace.id))
      .limit(1);
    const categoryId = category?.id ?? 0;

    await activeSeries({
      amount: "-50.00",
      intervalDays: 30,
      nextExpectedDate: addDays(today, 10),
      label: "Llum",
      categoryId,
    });
    await activeSeries({
      amount: "800.00",
      intervalDays: 30,
      nextExpectedDate: addDays(today, 20),
      label: "Nomina",
      categoryId,
    });

    const forecast = await buildForecast(workspace, 30);
    const day0 = forecast.points[0];
    const beforeBill = forecast.points[9];

    expect(money(forecast.dailySpend).gt(0)).toBe(true);
    expect(money(forecast.highDailySpend).gt(money(forecast.dailySpend))).toBe(true);
    expect(day0?.high).toBe("1000.00");
    expect(beforeBill?.high).toBe(day0?.high);
    expect(money(beforeBill?.expected).lt(money(day0?.expected ?? "0"))).toBe(true);
    expect(money(beforeBill?.low).lt(money(beforeBill?.expected ?? "0"))).toBe(true);
    expect(forecast.nextIncome?.day).toBe(addDays(today, 20));
    expect(forecast.nextIncome?.amount).toBe("800.00");
    expect(forecast.lowPoint).not.toBeNull();
    expect((forecast.lowPoint?.day ?? "") < (forecast.nextIncome?.day ?? "")).toBe(true);
  });

  test("the figures add up and each receipt leaves a balance", async () => {
    const today = todayLocal();
    await transaction("v", `${addMonths(today.slice(0, 7), -1)}-15`, "-365.00");
    const [category] = await db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.ledgerId, workspace.id))
      .limit(1);
    for (const [label, amount] of [
      ["Llum", "-50.00"],
      ["Aigua", "-20.00"],
    ] as const) {
      await activeSeries({
        amount,
        intervalDays: 60,
        nextExpectedDate: addDays(today, 10),
        label,
        categoryId: category?.id ?? 0,
      });
    }

    const forecast = await buildForecast(workspace, 30);
    const [first, second] = forecast.events;

    expect(forecast.confirmedTotal).toBe("-70.00");
    expect(forecast.finalBalance).toBe(
      money(forecast.openingBalance)
        .plus(money(forecast.confirmedTotal))
        .minus(money(forecast.habitualSpend))
        .toFixed(2),
    );
    expect(forecast.finalBalance).toBe(forecast.points.at(-1)?.expected ?? "");
    expect(first?.categoryName).toBe(category?.name ?? "");
    expect(money(second?.balanceAfter ?? "0").toFixed(2)).toBe(
      money(first?.balanceAfter ?? "0")
        .plus(money(second?.amount ?? "0"))
        .toFixed(2),
    );
    expect(forecast.range.high).toBe("930.00");
    expect(forecast.range.low).toBe("180.00");
  });

  test("a household that spends more than the fixed rate keeps its figure in range", async () => {
    const today = todayLocal();
    for (let i = 0; i < 12; i += 1) {
      await transaction(`m${i}`, `${addMonths(today.slice(0, 7), -(12 - i))}-15`, "-1500.00");
    }

    const forecast = await buildForecast(workspace, 30);
    expect(forecast.highDailySpend).toBe(forecast.dailySpend);
    expect(forecast.range.low).toBe(forecast.finalBalance);
  });

  test("the overdraft follows the expected line, not the top of the range", async () => {
    const today = todayLocal();
    const current = today.slice(0, 7);
    for (let i = 0; i < 12; i += 1) {
      const month = addMonths(current, -(12 - i));
      await transaction(`gran${i}`, `${month}-15`, "-3000.00");
    }

    const forecast = await buildForecast(workspace, 30);
    expect(forecast.points.every((point) => money(point.high).gte(1000))).toBe(true);
    expect(forecast.firstOverdraft).not.toBeNull();
    expect(await checkOverdrafts(workspace, 30)).toBe(1);
  });

  test("the implied opening is reported and the drawn line still starts from the bank balance", async () => {
    await transaction("antic", addDays(todayLocal(), -40), "-100.00");

    const forecast = await buildForecast(workspace, 10);
    expect(forecast.openingBalance).toBe("1000.00");
    expect(forecast.history[forecast.history.length - 1]?.balance).toBe("1000.00");
    expect(forecast.impliedOpening).toBe("1100.00");
  });
});

describe("the overdraft alert", () => {
  test("fires when a confirmed schedule crosses the threshold", async () => {
    const [category] = await db
      .insert(categories)
      .values({
        ledgerId: workspace.id,
        parentId: null,
        slug: "lloguer-gran",
        name: "Lloguer",
        kind: "expense",
        color: "#000000",
        icon: "",
        isSystem: false,
        position: 0,
      })
      .returning();

    // 200 EUR every 5 days: the 1000 runs out in under 60 days.
    await activeSeries({
      amount: "-200.00",
      intervalDays: 5,
      nextExpectedDate: addDays(todayLocal(), 1),
      label: "Lloguer",
      categoryId: category?.id ?? 0,
    });

    const forecast = await buildForecast(workspace, 60);
    expect(forecast.firstOverdraft).not.toBeNull();

    const created = await checkOverdrafts(workspace, 60);
    expect(created).toBe(1);

    const [alert] = await db
      .select()
      .from(alerts)
      .where(eq(alerts.type, "projected_overdraft"));
    expect(alert?.title).toContain("possible descobert");
    expect(alert?.ledgerId).toBe(workspace.id);
  });

  test("is not opened again while the breach stays the same", async () => {
    const [category] = await db
      .insert(categories)
      .values({
        ledgerId: workspace.id,
        parentId: null,
        slug: "lloguer-gran-2",
        name: "Lloguer",
        kind: "expense",
        color: "#000000",
        icon: "",
        isSystem: false,
        position: 0,
      })
      .returning();

    await activeSeries({
      amount: "-200.00",
      intervalDays: 5,
      nextExpectedDate: addDays(todayLocal(), 1),
      label: "Lloguer",
      categoryId: category?.id ?? 0,
    });

    await checkOverdrafts(workspace, 60);
    const second = await checkOverdrafts(workspace, 60);
    expect(second).toBe(0);
  });

  test("does not fire if the balance holds", async () => {
    expect(await checkOverdrafts(workspace, 60)).toBe(0);
  });
});

describe("the report aggregates", () => {
  test("transfers and excluded ones are neither income nor expense", async () => {
    const today = todayLocal();
    await transaction("normal", today, "-50.00");
    await transaction("traspas", today, "-500.00", { transferGroupId: "g1" });
    await transaction("exclos", today, "-500.00", { isExcluded: true });
    await transaction("pendent", today, "-500.00", { status: "pending" });

    const totals = await incomeAndExpenses([workspace.id], null, null);
    expect(Number(totals.expenses)).toBe(50);
  });

  test("the monthly series separates the months", async () => {
    await transaction("a", "2026-01-15", "-100.00");
    await transaction("b", "2026-02-10", "-200.00");
    await transaction("c", "2026-02-20", "300.00");

    const series = await monthlySeries([workspace.id], "2026-01-01", "2026-03-01");
    expect(series).toHaveLength(2);
    expect(series[0]?.periode).toBe("2026-01");
    expect(Number(series[0]?.expenses)).toBe(100);
    expect(Number(series[0]?.variableExpenses)).toBe(100);
    expect(Number(series[0]?.fixedExpenses)).toBe(0);
    expect(series[1]?.periode).toBe("2026-02");
    expect(Number(series[1]?.expenses)).toBe(200);
    expect(Number(series[1]?.income)).toBe(300);
    expect(Number(series[1]?.cleaned)).toBe(100);
  });

  test("the monthly series separates fixed and variable expenses", async () => {
    const [category] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.ledgerId, workspace.id))
      .limit(1);
    const categoryId = category?.id ?? 0;

    const fixedId = await transaction("fixa", "2026-03-05", "-80.00", { categoryId });
    await transaction("variable", "2026-03-12", "-40.00");

    const series = await activeSeries({
      amount: "-80.00",
      intervalDays: 30,
      nextExpectedDate: addDays(todayLocal(), 20),
      categoryId,
      label: "Lloguer",
    });
    expect(series).toBeDefined();
    await db.insert(recurringOccurrences).values({
      seriesId: series?.id ?? 0,
      transactionId: fixedId,
      occurredOn: "2026-03-05",
      amount: "-80.00",
    });

    const points = await monthlySeries([workspace.id], "2026-03-01", "2026-04-01");
    expect(points).toHaveLength(1);
    expect(Number(points[0]?.expenses)).toBe(120);
    expect(Number(points[0]?.fixedExpenses)).toBe(80);
    expect(Number(points[0]?.variableExpenses)).toBe(40);
  });
});

describe("monthlyBalanceChanges", () => {
  test("last closed month and average over whole months only", async () => {
    // History starts on 15 June: June is half there and does not count.
    await transaction("m-jun", "2026-06-15", "999.00");
    await transaction("m-jul-1", "2026-07-03", "300.00");
    await transaction("m-jul-2", "2026-07-20", "-100.00");
    // August: nothing at all, which is a change of zero.
    await transaction("m-sep", "2026-09-10", "-60.00");
    // The current month is not closed yet.
    await transaction("m-oct", "2026-10-02", "5000.00");

    const changes = await monthlyBalanceChanges([workspace.id], "2026-10-15");
    expect(changes.lastMonth).toEqual({ period: "2026-09", change: "-60.00" });
    // (200 + 0 - 60) / 3
    expect(changes.average).toEqual({ change: "46.67", months: 3 });
  });

  test("no more than twelve closed months", async () => {
    await transaction("m-old", "2024-01-01", "1.00");
    for (let m = 1; m <= 12; m += 1) {
      await transaction(`m-${String(m)}`, `2025-${String(m).padStart(2, "0")}-05`, "10.00");
    }
    await transaction("m-dec-24", "2024-12-05", "9999.00");

    const changes = await monthlyBalanceChanges([workspace.id], "2026-01-20");
    expect(changes.average).toEqual({ change: "10.00", months: 12 });
  });

  test("with no whole month there is nothing to say", async () => {
    await transaction("m-late", "2026-09-03", "10.00");
    expect(await monthlyBalanceChanges([workspace.id], "2026-09-20")).toEqual({
      lastMonth: null,
      average: null,
    });
  });
});
