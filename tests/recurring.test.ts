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
import { listTransactions } from "../src/services/transactions.ts";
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
});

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
    const editor = await member("editor", other?.id);
    const res = await requestAs(editor, `/e/altre/recurrents/${id}/recupera`, {
      method: "POST",
    });
    expect(res.status).toBe(404);
    expect((await seriesInWorkspace(id, ledgerId)).status).toBe("dismissed");
  });
});
