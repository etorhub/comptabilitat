/**
 * Subscripcions: the yearly cost, the rises in price, and who has the page.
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
import { todayLocal } from "../src/lib/time.ts";
import { priceBeforeRise, subscriptions } from "../src/services/subscriptions.ts";
import { seedCategories } from "../src/services/seed.ts";
import { PASSWORD, requestAs, signIn } from "./helpers.ts";

const SLUG = "oci-i-cultura-subscripcions";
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
      kind: "personal",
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
      description: "SUBSCRIPCIO",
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
  options: {
    charges?: number[];
    next?: string;
    contribution?: boolean;
    mode?: "exact" | "average";
    status?: "active" | "suggested";
    slug?: string;
  } = {},
): Promise<void> {
  key += 1;
  const [row] = await db
    .insert(recurringSeries)
    .values({
      ledgerId,
      signature: options.contribution ? `t|e999${key}|in` : `s${key}`,
      label,
      categoryId: await category(options.slug ?? SLUG),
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

describe("a rise in price", () => {
  const cases: [string, string[], string | null][] = [
    ["no charge", [], null],
    ["always the same", ["-9.99", "-9.99"], null],
    ["it went up and stayed", ["-9.99", "-11.99", "-11.99"], "9.99"],
    ["the last rise, not the first", ["-8.00", "-9.99", "-11.99"], "9.99"],
    ["it went down", ["-11.99", "-9.99"], null],
    ["cents of another currency", ["-9.99", "-10.08"], null],
  ];
  for (const [what, prices, before] of cases) {
    test(what, () => expect(priceBeforeRise(prices)).toBe(before));
  }
});

describe("the subscriptions", () => {
  test("what they cost in a year, at the price of the last charge", async () => {
    const video = [
      await movement("2026-10-05", "-10.00"),
      await movement("2026-11-05", "-12.00"),
      await movement("2026-12-05", "-12.00"),
    ];
    await series("Vídeo", "monthly", "-10.00", { charges: video, next: "2027-01-05" });
    await series("Domini", "annual", "-20.00", { next: "2027-06-15" });
    await series("Música", "monthly", "-5.00", { next: "2026-12-01" });
    await series("Per confirmar", "monthly", "-7.00", { status: "suggested" });
    await series("Llum", "monthly", "-70.00", { slug: "subministraments-electricitat" });

    const found = await subscriptions(ledgerId, TODAY);
    expect(
      found.list.map((one) => [one.name, one.yearlyCost, one.before, one.daysLate]),
    ).toEqual([
      ["Vídeo", "144.00", "10.00", 0],
      ["Música", "60.00", null, 9],
      ["Domini", "20.00", null, 0],
    ]);
    expect(found).toMatchObject({
      yearlyCost: "224.00",
      monthlyCost: "18.67",
      yearlyRise: "24.00",
      proposals: 1,
    });
  });

  test("a rise of long ago is no news", async () => {
    const charges = [
      await movement("2025-08-05", "-10.00"),
      await movement("2026-11-05", "-12.00"),
      await movement("2026-12-05", "-12.00"),
    ];
    await series("Vídeo", "monthly", "-12.00", { charges });
    expect((await subscriptions(ledgerId, TODAY)).yearlyRise).toBe("0.00");
  });
});

describe("the page", () => {
  async function viewer(allowed: boolean) {
    const email = `${allowed ? "si" : "no"}@exemple.cat`;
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
    if (allowed) {
      await db
        .insert(userLedgerPermissions)
        .values({ userId: user?.id ?? 0, ledgerId, role: "viewer" });
    }
    return signIn(email);
  }

  test("a personal espai has it, in the menu and in Resum", async () => {
    await series("Vídeo", "monthly", "-10.00", { next: todayLocal() });
    const session = await viewer(true);
    const text = await (await requestAs(session, "/e/pis/subscripcions")).text();
    expect(text).toContain("Pagues 1 subscripció");
    const summary = await (await requestAs(session, "/e/pis")).text();
    expect(summary).toContain('href="/e/pis/subscripcions"');
    expect(summary).toContain("Vídeo");
  });

  test("without any, the page says where they come from", async () => {
    const text = await (await requestAs(await viewer(true), "/e/pis/subscripcions")).text();
    expect(text).toContain("Encara no hi ha cap subscripció");
  });

  test("an espai for expenses has none, and nobody else sees it", async () => {
    expect((await requestAs(await viewer(false), "/e/pis/subscripcions")).status).toBe(404);
    const session = await viewer(true);
    await db.update(ledgers).set({ kind: "expenses" }).where(eq(ledgers.id, ledgerId));
    expect((await requestAs(session, "/e/pis/subscripcions")).status).toBe(404);
    expect(await (await requestAs(session, "/e/pis")).text()).not.toContain("subscripcions");
  });
});
