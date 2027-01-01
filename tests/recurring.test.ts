/**
 * Detection of recurring series (schedules).
 *
 * The detector looks at the categorized history and **only proposes** series
 * (`status: suggested`, out of the forecast). It needs ≥3 occurrences at
 * regular intervals; there is no category gate and no subscription flag. The
 * person confirms (`confirmSeries` → `active`) or dismisses at `/recurrents`.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringOccurrences,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
  type CategoryKind,
} from "../src/db/schema/index.ts";
import {
  updateSeriesAmount,
  checkMissingBills,
  confirmSeries,
  createSeriesManual,
  dismissSeries,
  followAll,
  followByAmount,
  restoreSeries,
  detectRecurring,
  setSeriesInForecast,
  updateSeriesSettings,
} from "../src/services/recurring.ts";
import {
  seriesOccurrences,
  listSeries,
  seriesHistories,
  seriesInWorkspace,
} from "../src/services/recurring-list.ts";
import { expectedFlow } from "../src/services/forecast.ts";
import { variableSpendRate } from "../src/services/reports.ts";
import { listTransactions } from "../src/services/transactions.ts";
import {
  createSeriesFromBill,
  pickedBill,
  searchBills,
} from "../src/services/recurring-pick.ts";
import { ConflictError } from "../src/lib/http.ts";
import { seedCategories } from "../src/services/seed.ts";
import { addDays, todayLocal } from "../src/lib/time.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { PASSWORD, requestAs, signIn } from "./helpers.ts";
import { espaiUi } from "../src/lib/espai-color.ts";

let ledgerId = 0;
let accountId = 0;

/** Inserts a transaction with a given category (and, optionally, a merchant). */
async function transaction(
  key: string,
  date: string,
  amount: string,
  categoryId: number | null,
  merchantId: number | null = null,
  extra: Partial<{ transferGroupId: string; isExcluded: boolean }> = {},
) {
  await db.insert(transactions).values({
    accountId,
    ledgerId,
    dedupKey: key,
    source: "manual",
    bookingDate: date,
    amount: amount,
    currency: "EUR",
    status: "booked",
    description: "Rebut",
    normalizedDescription: "REBUT GENERIC",
    counterparty: "",
    bankTransactionCode: "",
    merchantId: merchantId,
    categoryId,
    categorySource: categoryId === null ? "none" : "user",
    needsReview: false,
    transferGroupId: extra.transferGroupId ?? null,
    notes: "",
    tags: [],
    isExcluded: extra.isExcluded ?? false,
    raw: {},
  });
}

async function merchant(name: string): Promise<number> {
  const [m] = await db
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
  return m?.id ?? 0;
}

async function category(slug: string, opts: { kind?: CategoryKind } = {}): Promise<number> {
  const [c] = await db
    .insert(categories)
    .values({
      ledgerId,
      parentId: null,
      slug,
      name: slug,
      kind: opts.kind ?? "expense",
      color: "#000000",
      icon: "",
      isSystem: false,
      position: 0,
    })
    .returning();
  return c?.id ?? 0;
}

beforeEach(async () => {
  await db.delete(recurringOccurrences);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(alerts);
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
      ledgerId,
      ebAccountUid: "uid-rec",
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
});

describe("it has to be categorized", () => {
  test("a transaction with no category generates nothing even if the rest are", async () => {
    const c = await category("subscripcions");
    const m = await merchant("NETFLIX");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`n${i}`, addDays(today, -days), "-12.99", i === 0 ? null : c, m);
    }

    // Only two of the three have a category: it does not reach the minimum number of occurrences.
    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(0);
  });

  test("the same merchant with two categories makes separate series", async () => {
    const rent = await category("lloguer");
    const dinners = await category("sopars-ocasionals");
    const m = await merchant("MARIA GARCIA");
    const today = todayLocal();

    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`ll${i}`, addDays(today, -days), "-350.00", rent, m);
    }
    // A single dinner: it does not reach 3 occurrences.
    await transaction("sopar", addDays(today, -5), "-42.50", dinners, m);

    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(1);

    const series = await listSeries(ledgerId);
    expect(series).toHaveLength(1);
    expect(series[0]?.categoryId).toBe(rent);
    expect(series[0]?.status).toBe("suggested");
    expect(series[0]?.includeInForecast).toBe(false);
  });
});

describe("what counts as a series", () => {
  test("three equal monthly bills create a suggested proposal", async () => {
    const c = await category("subscripcions");
    const netflix = await merchant("NETFLIX");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`n${i}`, addDays(today, -days), "-12.99", c, netflix);
    }

    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(1);

    const [series] = await listSeries(ledgerId);
    expect(series?.cadence).toBe("monthly");
    expect(series?.expectedAmount).toBe("-12.99");
    expect(series?.status).toBe("suggested");
    expect(series?.includeInForecast).toBe(false);
  });

  test("confirmSeries moves it to active and into the forecast", async () => {
    const c = await category("subscripcions");
    const netflix = await merchant("NETFLIX");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`n${i}`, addDays(today, -days), "-12.99", c, netflix);
    }
    await detectRecurring(ledgerId);
    const proposal = (await listSeries(ledgerId, { statuses: ["suggested"] }))[0];
    expect(proposal).toBeDefined();
    if (!proposal) throw new Error("calia una proposta");

    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });

    const [active] = await listSeries(ledgerId, { statuses: ["active"] });
    expect(active?.status).toBe("active");
    expect(active?.includeInForecast).toBe(true);
    expect(active?.cadence).toBe("monthly");
  });

  test("only two occurrences, no", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("NOMES DUES");
    const today = todayLocal();
    await transaction("a", addDays(today, -60), "-10.00", c, m);
    await transaction("b", addDays(today, -30), "-10.00", c, m);

    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(0);
  });

  test("three occurrences at irregular intervals, no", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("IRREGULAR");
    const today = todayLocal();
    await transaction("a", addDays(today, -100), "-10.00", c, m);
    await transaction("b", addDays(today, -43), "-10.00", c, m);
    await transaction("c", addDays(today, -2), "-10.00", c, m);

    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(0);
  });

  test("a regular credit is a series too", async () => {
    const c = await category("nomina", { kind: "income" });
    const job = await merchant("EMPRESA");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`s${i}`, addDays(today, -days), "1800.00", c, job);
    }

    await detectRecurring(ledgerId);
    const [series] = await listSeries(ledgerId);
    expect(series?.status).toBe("suggested");
    expect(series?.expectedAmount).toBe("1800.00");
  });

  test("transfers between the owner's own accounts do not count", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("TRASPAS");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`t${i}`, addDays(today, -days), "-50.00", c, m, {
        transferGroupId: "g1",
      });
    }

    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(0);
  });

  test("nor do excluded transactions", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("EXCLOS");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`e${i}`, addDays(today, -days), "-50.00", c, m, { isExcluded: true });
    }

    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(0);
  });

  test("two merchants in the same category make separate series", async () => {
    const c = await category("subscripcions");
    const netflix = await merchant("NETFLIX");
    const spotify = await merchant("SPOTIFY");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`n${i}`, addDays(today, -days), "-12.99", c, netflix);
      await transaction(`s${i}`, addDays(today, -days), "-10.99", c, spotify);
    }

    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(2);
    expect(await listSeries(ledgerId)).toHaveLength(2);
  });
});

describe("detecting again", () => {
  test("updates the suggested series instead of duplicating it", async () => {
    const c = await category("subscripcions");
    const m = await merchant("SPOTIFY");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`p${i}`, addDays(today, -days), "-10.99", c, m);
    }

    await detectRecurring(ledgerId);
    const secondOne = await detectRecurring(ledgerId);

    expect(secondOne.createdRows).toBe(0);
    expect(secondOne.updatedRows).toBe(1);
    expect(await listSeries(ledgerId)).toHaveLength(1);
  });

  test("warns when an active exact series' amount drifts", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("GIMNAS");
    const today = todayLocal();
    for (const [i, days] of [120, 90, 60].entries()) {
      await transaction(`g${i}`, addDays(today, -days), "-30.00", c, m);
    }
    await detectRecurring(ledgerId);
    const proposal = (await listSeries(ledgerId, { statuses: ["suggested"] }))[0];
    expect(proposal).toBeDefined();
    if (!proposal) throw new Error("calia una proposta");
    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });

    // A direct debit much dearer than the others.
    await transaction("g-car", addDays(today, -30), "-45.00", c, m);
    const stats = await detectRecurring(ledgerId);

    expect(stats.alertList).toBe(1);
    const [alert] = await db
      .select()
      .from(alerts)
      .where(eq(alerts.type, "recurring_amount_change"));
    expect(alert?.title).toContain("puja");
  });
});

describe("the occurrences", () => {
  test("stay linked to the series and are not duplicated", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("LLUM");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`l${i}`, addDays(today, -days), "-55.00", c, m);
    }

    await detectRecurring(ledgerId);
    await detectRecurring(ledgerId);

    const [series] = await db
      .select()
      .from(recurringSeries)
      .where(eq(recurringSeries.ledgerId, ledgerId));
    const occurrences = await db
      .select()
      .from(recurringOccurrences)
      .where(eq(recurringOccurrences.seriesId, series?.id ?? 0));
    expect(occurrences).toHaveLength(3);
  });
});

describe("bills that do not arrive", () => {
  test("checkMissingBills warns about a late active exact series", async () => {
    const c = await category("gimnas");
    const m = await merchant("GIMNAS");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`g${i}`, addDays(today, -days), "-35.00", c, m);
    }
    await detectRecurring(ledgerId);
    const proposal = (await listSeries(ledgerId, { statuses: ["suggested"] }))[0];
    expect(proposal).toBeDefined();
    if (!proposal) throw new Error("calia una proposta");
    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });

    await db
      .update(recurringSeries)
      .set({ nextExpectedDate: addDays(today, -10), intervalDays: 30 })
      .where(eq(recurringSeries.ledgerId, ledgerId));

    const alertList = await checkMissingBills(ledgerId);
    expect(alertList).toBe(1);

    const [series] = await db
      .select()
      .from(recurringSeries)
      .where(eq(recurringSeries.ledgerId, ledgerId));
    // Confirmed exact ones stay active; they only warn.
    expect(series?.status).toBe("active");
  });
});

describe("manual CRUD", () => {
  test("createSeriesManual makes an active series in the forecast", async () => {
    const c = await category("lloguer");
    const id = await createSeriesManual(ledgerId, {
      label: "Lloguer pis",
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-850.00",
      nextExpectedDate: addDays(todayLocal(), 5),
    });

    const [series] = await listSeries(ledgerId, { statuses: ["active"] });
    expect(series?.id).toBe(id);
    expect(series?.label).toBe("Lloguer pis");
    expect(series?.expectedAmount).toBe("-850.00");
    expect(series?.includeInForecast).toBe(true);
    expect(series?.amountMode).toBe("exact");
  });

  test("revives a dismissed series with the same signature", async () => {
    const c = await category("lloguer");
    const id = await createSeriesManual(ledgerId, {
      label: "Lloguer",
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-800.00",
      nextExpectedDate: todayLocal(),
    });
    await dismissSeries(id);

    const revived = await createSeriesManual(ledgerId, {
      label: "Lloguer nou",
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-900.00",
      nextExpectedDate: addDays(todayLocal(), 10),
    });
    expect(revived).toBe(id);

    const [series] = await listSeries(ledgerId, { statuses: ["active"] });
    expect(series?.label).toBe("Lloguer nou");
    expect(series?.expectedAmount).toBe("-900.00");
    expect(series?.status).toBe("active");
  });

  test("a conflict if there is already an active one", async () => {
    const c = await category("lloguer");
    await createSeriesManual(ledgerId, {
      label: "Lloguer",
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-800.00",
      nextExpectedDate: todayLocal(),
    });

    await expect(
      createSeriesManual(ledgerId, {
        label: "Un altre",
        categoryId: c,
        cadence: "monthly",
        expectedAmount: "-700.00",
        nextExpectedDate: todayLocal(),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  test("updateSeriesAmount pins the amount", async () => {
    const c = await category("subscripcions");
    const id = await createSeriesManual(ledgerId, {
      label: "Netflix",
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-12.99",
      nextExpectedDate: todayLocal(),
    });

    await updateSeriesAmount(id, "-15.00");
    const [series] = await listSeries(ledgerId, { statuses: ["active"] });
    expect(series?.expectedAmount).toBe("-15.00");
    expect(series?.amountMode).toBe("exact");
  });

  test("dismissSeries takes an active one off the list", async () => {
    const c = await category("lloguer");
    const id = await createSeriesManual(ledgerId, {
      label: "Lloguer",
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-800.00",
      nextExpectedDate: todayLocal(),
    });
    await dismissSeries(id);
    expect(await listSeries(ledgerId, { statuses: ["active"] })).toHaveLength(0);
  });
});

describe("transactions and recurring series", () => {
  const baseFilter = {
    accountId: null as number | null,
    dateFrom: null as string | null,
    dateTo: null as string | null,
    categoryIds: [] as number[],
    merchantId: null as number | null,
    search: "",
    tag: null as string | null,
    operationType: [] as [],
    cards: [] as string[],
    onlyReview: false,
    onlyUnclassified: false,
    includeTransfers: true,
    limit: 50,
    offset: 0,
  };

  test("a linked transaction carries serieId", async () => {
    const c = await category("subscripcions");
    const netflix = await merchant("NETFLIX");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`n${i}`, addDays(today, -days), "-12.99", c, netflix);
    }
    await detectRecurring(ledgerId);

    const page = await listTransactions(ledgerId, baseFilter);
    expect(page.items).toHaveLength(3);
    expect(page.items.every((i) => i.seriesId !== null)).toBe(true);
  });

  test("the expected ones do not appear in the transaction list", async () => {
    const c = await category("lloguer");
    await createSeriesManual(ledgerId, {
      label: "Lloguer pis",
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-850.00",
      nextExpectedDate: addDays(todayLocal(), 3),
    });

    const page = await listTransactions(ledgerId, baseFilter);
    expect(page.items.every((i) => i.seriesId === null || i.id > 0)).toBe(true);
    expect(page.items.some((i) => i.description === "Lloguer pis")).toBe(false);
  });

  test("seriesOccurrences returns the linked transactions", async () => {
    const c = await category("subscripcions");
    const spotify = await merchant("SPOTIFY");
    const today = todayLocal();
    for (const [i, days] of [90, 60, 30].entries()) {
      await transaction(`s${i}`, addDays(today, -days), "-9.99", c, spotify);
    }
    await detectRecurring(ledgerId);
    const [series] = await listSeries(ledgerId, { statuses: ["suggested"] });
    expect(series).toBeDefined();
    if (!series) return;

    const occurrences = await seriesOccurrences(series.id, ledgerId);
    expect(occurrences).toHaveLength(3);
  });
});

describe("pausing, discarding and the panel", () => {
  async function lateSeries(label: string) {
    const c = await category(`cat-${label}`);
    const id = await createSeriesManual(ledgerId, {
      label,
      categoryId: c,
      cadence: "monthly",
      expectedAmount: "-40.00",
      nextExpectedDate: addDays(todayLocal(), -4),
    });
    return id;
  }

  test("a bill 3 days late raises the missing alert", async () => {
    await lateSeries("Llum");
    expect(await checkMissingBills(ledgerId)).toBe(1);
  });

  test("a paused series raises no alert and its open one is resolved", async () => {
    const id = await lateSeries("Aigua");
    await checkMissingBills(ledgerId);
    await setSeriesInForecast(id, false);

    expect(await checkMissingBills(ledgerId)).toBe(0);
    const [alert] = await db
      .select()
      .from(alerts)
      .where(eq(alerts.dedupKey, `missing:${id}`));
    expect(alert?.status).toBe("resolved");
  });

  test("a discarded series raises no alert and its open one is resolved", async () => {
    const id = await lateSeries("Gas");
    await checkMissingBills(ledgerId);
    await dismissSeries(id);

    expect(await checkMissingBills(ledgerId)).toBe(0);
    const [alert] = await db
      .select()
      .from(alerts)
      .where(eq(alerts.dedupKey, `missing:${id}`));
    expect(alert?.status).toBe("resolved");
  });

  test("an amount within 20% raises no alert, beyond it does", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("GIMNAS");
    const today = todayLocal();
    for (const [i, days] of [120, 90, 60].entries()) {
      await transaction(`g${i}`, addDays(today, -days), "-30.00", c, m);
    }
    await detectRecurring(ledgerId);
    const proposal = (await listSeries(ledgerId, { statuses: ["suggested"] }))[0];
    if (!proposal) throw new Error("calia una proposta");
    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });

    await transaction("g-near", addDays(today, -30), "-35.00", c, m);
    expect((await detectRecurring(ledgerId)).alertList).toBe(0);

    await transaction("g-far", addDays(today, -1), "-40.00", c, m);
    expect((await detectRecurring(ledgerId)).alertList).toBe(1);
  });

  test("the panel's amount mode takes the last charge", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("LLUM");
    const today = todayLocal();
    for (const [i, [days, amount]] of [
      [120, "-50.00"],
      [90, "-52.00"],
      [60, "-55.00"],
    ].entries()) {
      await transaction(`l${i}`, addDays(today, -(days as number)), amount as string, c, m);
    }
    await detectRecurring(ledgerId);
    const proposal = (await listSeries(ledgerId, { statuses: ["suggested"] }))[0];
    if (!proposal) throw new Error("calia una proposta");
    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });

    await updateSeriesSettings(proposal.id, { cadence: "monthly", amountMode: "last" });
    const [series] = await listSeries(ledgerId, { statuses: ["active"] });
    expect(series?.amountMode).toBe("last");
    expect(series?.expectedAmount).toBe("-55.00");

    const history = (await seriesHistories(ledgerId, series ? [series] : [])).get(proposal.id);
    expect(history?.charges).toHaveLength(3);
    expect(history?.charges[0]?.amount).toBe("-55.00");
  });

  test("a new frequency moves the forecast at once, as the detector would", async () => {
    const c = await category("recurrent-auto");
    const m = await merchant("ASSEGURANÇA");
    const today = todayLocal();
    for (const [i, days] of [70, 40, 10].entries()) {
      await transaction(`a${i}`, addDays(today, -days), "-60.00", c, m);
    }
    await detectRecurring(ledgerId);
    const proposal = (await listSeries(ledgerId, { statuses: ["suggested"] }))[0];
    if (!proposal) throw new Error("calia una proposta");
    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });
    const expected = async () =>
      (await expectedFlow(ledgerId, addDays(today, 90))).events.map(({ day }) => day);
    expect(await expected()).toEqual([20, 50, 80].map((days) => addDays(today, days)));

    await updateSeriesSettings(proposal.id, { cadence: "annual", amountMode: "exact" });
    expect(await expected()).toEqual([]);
    const { nextExpectedDate } = await seriesInWorkspace(proposal.id, ledgerId);
    await detectRecurring(ledgerId);
    expect((await seriesInWorkspace(proposal.id, ledgerId)).nextExpectedDate).toBe(
      nextExpectedDate,
    );
  });

  test("a new frequency keeps the date somebody typed when nothing has been charged", async () => {
    const id = await lateSeries("Quota");
    const typed = (await seriesInWorkspace(id, ledgerId)).nextExpectedDate;
    await updateSeriesSettings(id, { cadence: "quarterly", amountMode: "exact" });
    expect((await seriesInWorkspace(id, ledgerId)).nextExpectedDate).toBe(typed);
  });
});

async function member(role: "viewer" | "editor", workspace = ledgerId) {
  const email = `${role}-${workspace}@exemple.cat`;
  await db.delete(users).where(eq(users.email, email));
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
  await db
    .insert(userLedgerPermissions)
    .values({ userId: user?.id ?? 0, ledgerId: workspace, role });
  return signIn(email);
}

async function otherEspai(): Promise<number> {
  const [other] = await db
    .insert(ledgers)
    .values({
      code: "altre",
      name: "Altre",
      description: "",
      currency: "EUR",
      color: "#2563eb",
      colorUi: espaiUi("#2563eb"),
      overdraftThreshold: "0.00",
      position: 1,
      isActive: true,
      alertRecipients: [],
    })
    .returning();
  return other?.id ?? 0;
}

describe("taking back a dismissal", () => {
  const today = todayLocal();

  /** A confirmed monthly income, dismissed before its last payment came in. */
  async function dismissedIncome() {
    const c = await category("nomina", { kind: "income" });
    const m = await merchant("EMPRESA");
    for (const [i, days] of [100, 70, 40].entries()) {
      await transaction(`n${i}`, addDays(today, -days), "1500.00", c, m);
    }
    await detectRecurring(ledgerId);
    const [proposal] = await listSeries(ledgerId, { statuses: ["suggested"] });
    if (!proposal) throw new Error("no proposal");
    await confirmSeries(proposal.id, { cadence: "monthly", amountMode: "exact" });
    await updateSeriesAmount(proposal.id, "1600.00");
    await dismissSeries(proposal.id);
    await transaction("n3", addDays(today, -10), "1500.00", c, m);
    await detectRecurring(ledgerId);
    return proposal.id;
  }

  test("keeps its amount and expects the charge after the last one", async () => {
    const id = await dismissedIncome();
    await restoreSeries(await seriesInWorkspace(id, ledgerId));

    expect(await listSeries(ledgerId)).toMatchObject([
      {
        id,
        status: "active",
        includeInForecast: true,
        expectedAmount: "1600.00",
        occurrencesCount: 4,
        nextExpectedDate: addDays(today, 20),
      },
    ]);
    expect(await seriesOccurrences(id, ledgerId)).toHaveLength(4);
    expect(await checkMissingBills(ledgerId)).toBe(0);
  });

  test("the button is there for an editor, works once, and moves the row", async () => {
    const id = await dismissedIncome();
    const page = "/e/personal/previsio/recurrents";
    const url = `/e/personal/recurrents/${id}/recupera`;

    const viewer = await member("viewer");
    expect(await (await requestAs(viewer, page)).text()).not.toContain(url);
    expect((await requestAs(viewer, url, { method: "POST" })).status).toBe(403);

    const editor = await member("editor");
    expect(await (await requestAs(editor, page)).text()).toContain(url);
    const done = await requestAs(editor, url, { method: "POST" });
    expect(done.status).toBe(200);
    const html = await done.text();
    expect(html).toContain('id="resum-recurrents"');
    expect(html).toContain(`id="serie-${id}"`);
    expect(html).not.toContain(url);
    expect((await requestAs(editor, url, { method: "POST" })).status).toBe(409);
  });

  test("a series of another espai is not there", async () => {
    const id = await dismissedIncome();
    const other = await otherEspai();
    const editor = await member("editor", other);
    const res = await requestAs(editor, `/e/altre/recurrents/${id}/recupera`, {
      method: "POST",
    });
    expect(res.status).toBe(404);
    expect((await seriesInWorkspace(id, ledgerId)).status).toBe("dismissed");
  });
});

describe("starting from a movement", () => {
  const today = todayLocal();
  const ago = (days: number) => addDays(today, -days);
  const everything = {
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
  };
  const page = "/e/personal/previsio/recurrents";
  const search = (q: string) =>
    `/e/personal/recurrents/fragment/cerca?${new URLSearchParams({ q })}`;

  /** Three quarterly bills of the same company, the last one dearer. */
  async function quarterly() {
    const c = await category("assegurances");
    const m = await merchant("Mutua Exemple");
    for (const [i, [days, amount]] of (
      [
        [200, "-80.00"],
        [109, "-80.00"],
        [18, "-84.50"],
      ] as const
    ).entries()) {
      await transaction(`q${i}`, ago(days), amount, c, m);
    }
    return { c, m };
  }

  async function idOf(key: string): Promise<number> {
    const [row] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.dedupKey, key));
    return row?.id ?? 0;
  }

  const answers = {
    label: "Assegurança",
    categoryId: 0,
    cadence: "quarterly",
    amount: "84.50",
    nextExpectedDate: addDays(today, 73),
  } as const;

  test("a bill that repeats comes first, with what it says about itself, and then its charges", async () => {
    const { c } = await quarterly();
    expect(await searchBills(ledgerId, everything, 8)).toMatchObject([
      {
        count: 3,
        label: "Mutua Exemple",
        categoryId: c,
        amount: "-84.50",
        day: ago(18),
        cadence: "quarterly",
        nextDate: addDays(today, 73),
        series: null,
        follow: "tots",
        canChoose: false,
        charges: {
          tots: [
            { bookingDate: ago(200) },
            { bookingDate: ago(109) },
            { bookingDate: ago(18) },
          ],
        },
      },
      { count: 1, day: ago(109), amount: "-80.00" },
      { count: 1, day: ago(200), amount: "-80.00" },
    ]);
  });

  test("a merchant that charges several things shows each amount, the repeated one first", async () => {
    const c = await category("escola");
    const m = await merchant("Escola Exemple");
    for (const [i, days] of [95, 65, 35, 5].entries()) {
      await transaction(`quota${i}`, ago(days), "-150.00", c, m);
    }
    await transaction("menjador", ago(50), "-60.00", c, m);
    await transaction("sortida", ago(2), "-25.00", c, m);

    const bills = await searchBills(ledgerId, everything, 8);
    expect(bills).toMatchObject([
      { amount: "-150.00", count: 4, day: ago(5), cadence: "monthly", nextDate: ago(-25) },
      { amount: "-25.00", count: 1, day: ago(2) },
      { amount: "-60.00", count: 1, day: ago(50) },
    ]);
    for (const bill of bills) {
      expect(bill.charges.tots).toHaveLength(6);
      expect(bill.charges.import).toHaveLength(bill.count);
      expect(bill.canChoose).toBe(true);
    }
  });

  test("three merchants are enough: each one is a single result", async () => {
    const c = await category("coses");
    for (const name of ["A", "B", "C"]) {
      const m = await merchant(name);
      await transaction(`${name}1`, ago(40), "-10.00", c, m);
      await transaction(`${name}2`, ago(10), "-90.00", c, m);
    }
    const bills = await searchBills(ledgerId, everything, 8);
    expect(bills.map(({ count }) => count)).toEqual([2, 2, 2]);
  });

  test("a single charge is taken as monthly, and an old one is not expected in the past", async () => {
    await transaction("un", ago(100), "-9.99", await category("oci"), await merchant("Un"));
    const bill = await pickedBill(ledgerId, await idOf("un"));
    expect(bill.cadence).toBe("monthly");
    expect(bill.nextDate).toBe(addDays(ago(100), 120));
  });

  test("transfers and excluded movements cannot start one", async () => {
    const c = await category("coses");
    await transaction("tr", ago(5), "-10.00", c, null, { transferGroupId: "g" });
    await transaction("ex", ago(5), "-10.00", c, null, { isExcluded: true });
    expect(await searchBills(ledgerId, everything, 8)).toEqual([]);
    for (const key of ["tr", "ex"]) {
      expect(pickedBill(ledgerId, await idOf(key))).rejects.toThrow("no existeix");
    }
  });

  test("a masked movement is not counted with the visible ones of its merchant", async () => {
    await quarterly();
    await db
      .update(transactions)
      .set({ displayDescription: "Regal" })
      .where(eq(transactions.dedupKey, "q1"));
    const bills = await searchBills(ledgerId, everything, 8);
    expect(bills.map(({ label, charges }) => [label, charges.tots.length])).toEqual([
      ["Mutua Exemple", 2],
      ["Regal", 1],
      ["Mutua Exemple", 2],
    ]);
  });

  test("it links the earlier charges and leaves the movements alone", async () => {
    const { c } = await quarterly();
    const before = await db.select().from(transactions).orderBy(transactions.id);
    const bill = await pickedBill(ledgerId, await idOf("q0"));
    const id = await createSeriesFromBill(ledgerId, bill, answers);

    expect(await listSeries(ledgerId)).toMatchObject([
      {
        id,
        label: "Assegurança",
        categoryId: c,
        status: "active",
        cadence: "quarterly",
        expectedAmount: "-84.50",
        occurrencesCount: 3,
        firstSeenDate: ago(200),
        lastSeenDate: ago(18),
      },
    ]);
    expect(await seriesOccurrences(id, ledgerId)).toHaveLength(3);
    expect(await db.select().from(transactions).orderBy(transactions.id)).toEqual(before);

    // The nightly analysis agrees: nothing new, and nothing raised.
    const stats = await detectRecurring(ledgerId);
    expect(stats.createdRows).toBe(0);
    expect(await listSeries(ledgerId)).toHaveLength(1);

    const again = await pickedBill(ledgerId, await idOf("q0"));
    expect(again.series?.id).toBe(id);
    expect(createSeriesFromBill(ledgerId, again, answers)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  test("a proposal is confirmed and a dismissed one comes back, without a second series", async () => {
    await quarterly();
    await detectRecurring(ledgerId);
    const [proposal] = await listSeries(ledgerId, { statuses: ["suggested"] });
    if (!proposal) throw new Error("no proposal");
    const pick = async () =>
      createSeriesFromBill(ledgerId, await pickedBill(ledgerId, await idOf("q2")), answers);

    expect(await pick()).toBe(proposal.id);
    await dismissSeries(proposal.id);
    expect(await pick()).toBe(proposal.id);
    expect(await db.select().from(recurringSeries)).toMatchObject([{ status: "active" }]);
    expect(await seriesOccurrences(proposal.id, ledgerId)).toHaveLength(3);
  });

  test("a movement without a category takes one for the recurrent only", async () => {
    const m = await merchant("Gimnas");
    await transaction("g0", ago(10), "-30.00", null, m);
    const c = await category("esport");
    const bill = await pickedBill(ledgerId, await idOf("g0"));
    expect(bill.categoryId).toBeNull();
    await createSeriesFromBill(ledgerId, bill, { ...answers, categoryId: c });

    expect(await listSeries(ledgerId)).toMatchObject([{ categoryId: c }]);
    const [movement] = await db.select().from(transactions);
    expect(movement).toMatchObject({ categoryId: null, categorySource: "none" });
  });

  test("the panel searches, fills the form and adds it", async () => {
    const { c } = await quarterly();
    const editor = await member("editor");
    const text = async (url: string) => (await requestAs(editor, url)).text();
    const id = await idOf("q2");

    expect(await text(page)).toContain("/e/personal/recurrents/fragment/cerca");
    expect(await text(search("mútua"))).toContain(`fragment/nou?moviment=${id}`);
    expect(await text(search("mutua"))).toContain("3 càrrecs");
    expect(await text(search("84,50"))).toContain("−84,50");
    expect(await text(search("<b>res"))).toContain("Cap moviment per «&lt;b&gt;res»");

    const form = await text(`/e/personal/recurrents/fragment/nou?moviment=${id}`);
    expect(form).toContain('value="Mutua Exemple"');
    expect(form).toContain('value="84.50"');
    expect(form).toContain(`name="moviment" value="${id}"`);

    const send = (label: string) =>
      requestAs(editor, "/e/personal/recurrents", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          moviment: String(id),
          label,
          category_id: String(c),
          cadence: "quarterly",
          amount: "84,50",
          // The direction is the movement's, whatever arrives.
          sentit: "in",
          next_expected_date: addDays(today, 73),
        }).toString(),
      });
    const wrong = await send("");
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain(`name="moviment" value="${id}"`);

    const done = await send("Assegurança");
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('id="taula-recurrents-propostes"');
    const [series] = await listSeries(ledgerId);
    expect(series).toMatchObject({ expectedAmount: "-84.50", occurrencesCount: 3 });
    const after = await text(search("mutua"));
    expect(after).toContain(`recurrents?serie=${series?.id}`);
    expect(after.split("<li>")).toHaveLength(2);
  });

  test("only who can edit searches, and only in their own espai", async () => {
    await quarterly();
    const id = await idOf("q2");
    const viewer = await member("viewer");
    expect(await (await requestAs(viewer, page)).text()).not.toContain("rc-cerca");
    expect((await requestAs(viewer, search("mutua"))).status).toBe(403);

    const other = await member("editor", await otherEspai());
    const found = await requestAs(other, "/e/altre/recurrents/fragment/cerca?q=mutua");
    expect(await found.text()).toContain("Cap moviment");
    const url = `/e/altre/recurrents/fragment/nou?moviment=${id}`;
    expect((await requestAs(other, url)).status).toBe(404);

    const closed = await requestAs(other, search("mutua"));
    const missing = await requestAs(other, "/e/no-hi-es/recurrents/fragment/cerca?q=mutua");
    expect([closed.status, missing.status]).toEqual([404, 404]);
    expect(await closed.text()).toBe(await missing.text());
  });
});

describe("two recurrents of one merchant", () => {
  const today = todayLocal();
  const ago = (days: number) => addDays(today, -days);

  /** A monthly fee, with extras in between, the last one after the last fee. */
  async function school() {
    const c = await category("escola");
    const m = await merchant("Escola Exemple");
    for (const [i, days] of [100, 70, 40, 10].entries()) {
      await transaction(`quota${i}`, ago(days), "-150.00", c, m);
    }
    for (const [i, days] of [95, 62, 35, 3].entries()) {
      await transaction(`menjador${i}`, ago(days), "-60.00", c, m);
    }
    await transaction("sortida", ago(50), "-25.00", c, m);
    return { c, m };
  }

  async function bill(key: string) {
    const [row] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.dedupKey, key));
    return pickedBill(ledgerId, row?.id ?? 0);
  }

  async function add(key: string, label: string, follow: "tots" | "import" = "import") {
    const picked = await bill(key);
    return createSeriesFromBill(ledgerId, picked, {
      label,
      categoryId: 0,
      cadence: "monthly",
      amount: picked.amount.replace("-", ""),
      nextExpectedDate: picked.nextDate,
      follow,
    });
  }

  const byId = async (id: number) =>
    (await listSeries(ledgerId, { includeFinished: true })).find((s) => s.id === id);
  const openAlerts = async () =>
    (await db.select({ type: alerts.type, status: alerts.status }).from(alerts)).filter(
      ({ status }) => status === "new",
    );

  test("one by amount takes its own charges and lets the extras go", async () => {
    await school();
    const picked = await bill("quota3");
    expect(picked).toMatchObject({ canChoose: true, follow: "import" });
    const id = await add("quota3", "Quota");

    await detectRecurring(ledgerId);
    expect(await byId(id)).toMatchObject({
      byAmount: true,
      occurrencesCount: 4,
      lastSeenDate: ago(10),
      nextExpectedDate: addDays(today, 20),
    });
    expect(await seriesOccurrences(id, ledgerId)).toHaveLength(4);
    // The extra that came last is not a change of price.
    expect(await openAlerts()).toEqual([]);
  });

  test("the extras that are let go count as everyday spending again", async () => {
    await school();
    const id = await add("quota3", "Escola", "tots");
    const daily = async () => Number((await variableSpendRate([ledgerId], today)).daily);
    expect(await daily()).toBe(0);
    await followByAmount(await seriesInWorkspace(id, ledgerId));
    expect(await daily()).toBeGreaterThan(0);
  });

  test("the whole merchant goes on as it did, extras and alerts included", async () => {
    await school();
    const id = await add("quota3", "Escola", "tots");
    await detectRecurring(ledgerId);
    expect(await byId(id)).toMatchObject({
      byAmount: false,
      occurrencesCount: 9,
      nextExpectedDate: ago(-27),
    });
    expect(await openAlerts()).toMatchObject([{ type: "recurring_amount_change" }]);
  });

  test("the second one narrows the first, and each keeps its charges", async () => {
    await school();
    const quota = await add("quota3", "Quota", "tots");
    const second = await bill("menjador3");
    expect(second).toMatchObject({
      series: null,
      canChoose: false,
      follow: "import",
      narrows: { label: "Quota", amount: "-150.00" },
    });
    const menjador = await add("menjador3", "Menjador");

    for (const _ of [1, 2]) {
      expect(await byId(quota)).toMatchObject({
        byAmount: true,
        occurrencesCount: 4,
        nextExpectedDate: addDays(today, 20),
      });
      expect(await byId(menjador)).toMatchObject({
        byAmount: true,
        occurrencesCount: 4,
        lastSeenDate: ago(3),
      });
      expect(await seriesOccurrences(quota, ledgerId)).toHaveLength(4);
      await detectRecurring(ledgerId);
    }
    expect((await bill("quota0")).series?.id).toBe(quota);
    expect((await bill("sortida")).series).toBeNull();
    expect(add("quota0", "Una altra")).rejects.toBeInstanceOf(ConflictError);
    expect(await openAlerts()).toEqual([]);
  });

  test("an extra does not hide that the fee is missing", async () => {
    const { c, m } = await school();
    const id = await add("quota3", "Quota");
    await db.delete(transactions).where(eq(transactions.dedupKey, "quota3"));
    await transaction("menjador4", ago(1), "-60.00", c, m);
    await detectRecurring(ledgerId);
    expect(await byId(id)).toMatchObject({ nextExpectedDate: ago(10) });
    expect(await checkMissingBills(ledgerId)).toBe(1);
  });

  test("a new price is followed once somebody has typed it", async () => {
    const { c, m } = await school();
    const id = await add("quota3", "Quota");
    await transaction("quota4", today, "-200.00", c, m);
    await detectRecurring(ledgerId);
    expect(await seriesOccurrences(id, ledgerId)).toHaveLength(4);
    await updateSeriesAmount(id, "-200.00");
    await detectRecurring(ledgerId);
    expect(await seriesOccurrences(id, ledgerId)).toHaveLength(5);
  });

  test("the proposal of the merchant is answered, and a dismissed amount comes back", async () => {
    const c = await category("escola");
    const m = await merchant("Escola Exemple");
    for (const [i, days] of [100, 70, 40, 10].entries()) {
      await transaction(`quota${i}`, ago(days), "-150.00", c, m);
    }
    await detectRecurring(ledgerId);
    const [proposal] = await listSeries(ledgerId, { statuses: ["suggested"] });
    await transaction("extra", ago(5), "-20.00", c, m);
    const id = await add("quota3", "Quota");
    expect(id).toBe(proposal?.id ?? 0);

    await dismissSeries(id);
    await detectRecurring(ledgerId);
    expect(await listSeries(ledgerId)).toEqual([]);
    expect(await add("quota3", "Quota")).toBe(id);
    expect(await db.select().from(recurringSeries)).toHaveLength(1);
  });

  test("the panel changes what it follows, both ways, and only for an editor", async () => {
    await school();
    const id = await add("quota3", "Quota", "tots");
    const url = `/e/personal/recurrents/${id}/segueix`;
    const send = (as: Awaited<ReturnType<typeof signIn>>, segueix: string) =>
      requestAs(as, url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `segueix=${segueix}`,
      });
    const editor = await member("editor");
    expect((await send(editor, "import")).status).toBe(200);
    expect(await byId(id)).toMatchObject({ byAmount: true, occurrencesCount: 4 });
    expect((await send(editor, "tots")).status).toBe(200);
    expect(await byId(id)).toMatchObject({ byAmount: false, occurrencesCount: 9 });
    expect((await send(await member("viewer"), "import")).status).toBe(403);

    await add("menjador3", "Menjador");
    expect((await send(editor, "tots")).status).toBe(409);
    const stranger = await member("editor", await otherEspai());
    const foreign = await requestAs(stranger, url.replace("personal", "altre"), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "segueix=tots",
    });
    expect(foreign.status).toBe(404);
  });

  test("an amount that looks like no charge cannot be followed", async () => {
    await school();
    const id = await add("quota3", "Quota", "tots");
    await updateSeriesAmount(id, "-900.00");
    expect(await followByAmount(await seriesInWorkspace(id, ledgerId))).toBe(false);
    expect(await seriesOccurrences(id, ledgerId)).toHaveLength(9);
    await followAll(await seriesInWorkspace(id, ledgerId));
    expect(await byId(id)).toMatchObject({ byAmount: false });
  });

  test("without a merchant, one category can have more than one", async () => {
    const c = await category("quotes");
    for (const [i, days] of [70, 40, 10].entries()) {
      await transaction(`piano${i}`, ago(days), "-90.00", c);
      await transaction(`lloguer${i}`, ago(days), "-700.00", c);
    }
    const piano = await add("piano2", "Piano");
    const rent = await add("lloguer2", "Lloguer");
    await detectRecurring(ledgerId);
    expect(await byId(piano)).toMatchObject({ occurrencesCount: 3, expectedAmount: "-90.00" });
    expect(await byId(rent)).toMatchObject({ occurrencesCount: 3, expectedAmount: "-700.00" });
  });
});
