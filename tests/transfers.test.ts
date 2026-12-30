/**
 * Pairing of transfers between the owner's own accounts.
 *
 * This decides what counts as income and what does not, so when it gets it
 * wrong the error shows up in the reports and not on screen. The two
 * invariants that matter:
 *
 *   1. **Both legs, or neither.** A half pair takes the debit out of the
 *      reports and leaves the credit counting: the month comes out wrong by
 *      the whole amount, and it looks right.
 *   2. **A transaction excluded by hand enters no pair**, because pairing it
 *      would take the other leg out of the reports without anyone asking.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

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
import {
  incomeAndExpenses,
  leftOutTransfers,
  merchantBreakdown,
  monthlySeries,
  transferSummary,
} from "../src/services/reports.ts";
import { seedCategories } from "../src/services/seed.ts";
import { detectTransfers } from "../src/services/transfers.ts";
import { espaiUi } from "../src/lib/espai-color.ts";

const Today = new Date().toISOString().slice(0, 10);

function fewerDays(days: number): string {
  const d = new Date(`${Today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

let ledgerId = 0;
let accountA = 0;
let accountB = 0;

interface TransactionOptions {
  account: number;
  amount: string;
  day?: string;
  ledger?: number;
  categorySource?: "none" | "user" | "rule" | "merchant" | "llm";
  categoryId?: number | null;
  merchantId?: number | null;
  description?: string;
  isExcluded?: boolean;
  key?: string;
}

async function transaction(o: TransactionOptions): Promise<number> {
  const day = o.day ?? fewerDays(5);
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: o.account,
      ledgerId: o.ledger ?? ledgerId,
      dedupKey: o.key ?? `k-${o.account}-${o.amount}-${day}-${Math.random()}`,
      source: "enablebanking",
      bookingDate: day,
      amount: o.amount,
      currency: "EUR",
      status: "booked",
      description: o.description ?? "Traspas",
      normalizedDescription: "TRASPAS",
      counterparty: "",
      bankTransactionCode: "",
      merchantId: o.merchantId ?? null,
      categoryId: o.categoryId ?? null,
      categorySource: o.categorySource ?? "none",
      needsReview: false,
      notes: "",
      tags: [],
      isExcluded: o.isExcluded ?? false,
      raw: {},
    })
    .returning();
  return row?.id ?? 0;
}

async function read(id: number) {
  const [f] = await db.select().from(transactions).where(eq(transactions.id, id));
  if (!f) throw new Error("ha desaparegut");
  return f;
}

beforeEach(async () => {
  await db.delete(transactions);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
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
      name: "S",
      aspspName: "Santander",
      aspspCountry: "ES",
      psuType: "personal",
      status: "active",
      lastError: "",
    })
    .returning();

  const accountList = await db
    .insert(accounts)
    .values(
      ["uid-a", "uid-b"].map((uid) => ({
        connectionId: connection?.id ?? 0,
        ledgerId,
        ebAccountUid: uid,
        name: uid,
        product: "",
        iban: "ES00",
        currency: "EUR",
        cashAccountType: "CACC",
        usage: "PRIV",
        isActive: true,
        raw: {},
      })),
    )
    .returning();
  accountA = accountList.find((c) => c.ebAccountUid === "uid-a")?.id ?? 0;
  accountB = accountList.find((c) => c.ebAccountUid === "uid-b")?.id ?? 0;
});

describe("what gets paired", () => {
  test("an equal debit and credit from different accounts", async () => {
    const debit = await transaction({ account: accountA, amount: "-400.00" });
    const signIn = await transaction({ account: accountB, amount: "400.00" });

    expect(await detectTransfers(ledgerId)).toBe(1);

    const a = await read(debit);
    const b = await read(signIn);
    expect(a.transferGroupId).not.toBeNull();
    expect(a.transferGroupId).toBe(b.transferGroupId);
  });

  test("nothing from the same account is paired", async () => {
    await transaction({ account: accountA, amount: "-400.00" });
    await transaction({ account: accountA, amount: "400.00" });

    expect(await detectTransfers(ledgerId)).toBe(0);
  });

  test("nor with more than three days in between", async () => {
    await transaction({ account: accountA, amount: "-400.00", day: fewerDays(10) });
    await transaction({ account: accountB, amount: "400.00", day: fewerDays(1) });

    expect(await detectTransfers(ledgerId)).toBe(0);
  });

  test("nor with different amounts", async () => {
    await transaction({ account: accountA, amount: "-400.00" });
    await transaction({ account: accountB, amount: "399.00" });

    expect(await detectTransfers(ledgerId)).toBe(0);
  });

  test("one that already has a group is not looked at again", async () => {
    await transaction({ account: accountA, amount: "-400.00" });
    await transaction({ account: accountB, amount: "400.00" });
    await detectTransfers(ledgerId);

    expect(await detectTransfers(ledgerId)).toBe(0);
  });
});

describe("an excluded transaction", () => {
  test("enters no pair", async () => {
    const debit = await transaction({ account: accountA, amount: "-400.00", isExcluded: true });
    const signIn = await transaction({ account: accountB, amount: "400.00" });

    expect(await detectTransfers(ledgerId)).toBe(0);
    // And, above all, the other leg keeps counting in the reports.
    expect((await read(signIn)).transferGroupId).toBeNull();
    expect((await read(debit)).transferGroupId).toBeNull();
  });
});

describe("the category", () => {
  test("the transfer sets it if nobody has chosen one", async () => {
    const debit = await transaction({ account: accountA, amount: "-400.00" });
    await transaction({ account: accountB, amount: "400.00" });

    await detectTransfers(ledgerId);

    const a = await read(debit);
    expect(a.categorySource).toBe("rule");
    expect(a.categoryId).not.toBeNull();
  });

  test("but it does not touch the one a person set", async () => {
    const [own] = await db
      .select()
      .from(categories)
      .where(
        and(eq(categories.ledgerId, ledgerId), eq(categories.slug, "alimentacio-supermercat")),
      )
      .limit(1);

    const debit = await transaction({
      account: accountA,
      amount: "-400.00",
      categorySource: "user",
      categoryId: own?.id ?? null,
    });
    await transaction({ account: accountB, amount: "400.00" });

    await detectTransfers(ledgerId);

    const a = await read(debit);
    expect(a.categoryId).toBe(own?.id ?? 0);
    expect(a.categorySource).toBe("user");
    // But it does end up paired.
    expect(a.transferGroupId).not.toBeNull();
  });
});

describe("both legs, or neither", () => {
  test("if the second write fails, neither is left labelled", async () => {
    const debit = await transaction({ account: accountA, amount: "-400.00" });
    const signIn = await transaction({ account: accountB, amount: "400.00" });

    // A trigger that blows up the write of one of the two legs. It is the way
    // to really reach the case the transaction has to cover.
    await db.execute(sql`
      create or replace function peta_una_cama() returns trigger as $$
      begin
        if new.transfer_group_id is not null and new.amount > 0 then
          raise exception 'peta a posta';
        end if;
        return new;
      end $$ language plpgsql
    `);
    await db.execute(sql`
      create trigger peta_una_cama before update on transactions
      for each row execute function peta_una_cama()
    `);

    try {
      await expect(detectTransfers(ledgerId)).rejects.toThrow();
    } finally {
      await db.execute(sql`drop trigger if exists peta_una_cama on transactions`);
      await db.execute(sql`drop function if exists peta_una_cama()`);
    }

    // Neither of the two was marked: without the transaction, the debit would
    // have been left with a group and the credit without one.
    expect((await read(debit)).transferGroupId).toBeNull();
    expect((await read(signIn)).transferGroupId).toBeNull();
  });
});

/**
 * A rule's match counter.
 *
 * It is raised with `match_count + 1` **in the database**. If it were done
 * from the value read in JavaScript, two passes at once —the night's
 * synchronization and somebody applying a rule by hand— would tread on each
 * other and the counter would go backwards.
 */
async function otherWorkspace(code: string): Promise<{ ledgerId: number; accountId: number }> {
  const [workspace] = await db
    .insert(ledgers)
    .values({
      code,
      name: code,
      description: "",
      currency: "EUR",
      color: "#16a34a",
      colorUi: espaiUi("#16a34a"),
      overdraftThreshold: "0.00",
      position: 1,
      isActive: true,
      alertRecipients: [],
    })
    .returning();
  const id = workspace?.id ?? 0;
  await seedCategories(id);

  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: code,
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
      ledgerId: id,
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

  return { ledgerId: id, accountId: account?.id ?? 0 };
}

async function merchant(name: string, owner = ledgerId): Promise<number> {
  const [row] = await db
    .insert(merchants)
    .values({
      ledgerId: owner,
      normalizedName: name.toUpperCase(),
      displayName: name,
      defaultCategoryId: null,
      categorySource: "none",
      isConfirmed: false,
      transactionCount: 1,
      lastSeenAt: null,
    })
    .returning();
  return row?.id ?? 0;
}

/**
 * What reaches the reports once a pair exists.
 *
 * The pair is the rule, not the bank's word «transferència» and not the
 * merchant name. A move between two accounts this installation holds leaves
 * income and expenses. A payment to someone else does not.
 */
describe("what the reports count", () => {
  test("a transfer into another espai leaves both income and expenses", async () => {
    const calella = await otherWorkspace("calella");
    const day = fewerDays(5);
    const payee = await merchant("Traspas Entre Comptes");

    await transaction({
      account: accountA,
      amount: "-400.00",
      day,
      merchantId: payee,
      key: "personal-out",
    });
    await transaction({
      account: calella.accountId,
      amount: "400.00",
      day,
      ledger: calella.ledgerId,
      key: "calella-in",
    });

    expect(await detectTransfers(ledgerId)).toBe(1);

    expect((await incomeAndExpenses([ledgerId], null, null)).expenses).toBe("0.00");
    expect((await incomeAndExpenses([calella.ledgerId], null, null)).income).toBe("0.00");

    const ranking = await merchantBreakdown([ledgerId], null, null);
    expect(
      ranking.find((part) => part.merchantName === "Traspas Entre Comptes"),
    ).toBeUndefined();

    const personal = await transferSummary([ledgerId], null, null);
    expect(personal.expensesLeftOut).toBe("400.00");
    expect(personal.incomeLeftOut).toBe("0.00");
    expect(personal.traspassos).toBe("-400.00");

    const arrived = await transferSummary([calella.ledgerId], null, null);
    expect(arrived.incomeLeftOut).toBe("400.00");
    expect(arrived.expensesLeftOut).toBe("0.00");
    expect(arrived.traspassos).toBe("400.00");
  });

  test("a transfer inside one espai is left out and is not a line of its own", async () => {
    await transaction({ account: accountA, amount: "-250.00" });
    await transaction({ account: accountB, amount: "250.00" });
    await detectTransfers(ledgerId);

    const totals = await incomeAndExpenses([ledgerId], null, null);
    expect(totals.income).toBe("0.00");
    expect(totals.expenses).toBe("0.00");

    const summary = await transferSummary([ledgerId], null, null);
    expect(summary.expensesLeftOut).toBe("250.00");
    expect(summary.incomeLeftOut).toBe("250.00");
    expect(summary.traspassos).toBe("0.00");
  });

  test("a pair older than 120 days is still paired", async () => {
    await transaction({ account: accountA, amount: "-80.00", day: fewerDays(200) });
    await transaction({ account: accountB, amount: "80.00", day: fewerDays(199) });

    expect(await detectTransfers(ledgerId)).toBe(1);
  });

  test("a transfer to someone else stays spending", async () => {
    const payee = await merchant("Maria Garcia Lopez");
    await transaction({
      account: accountA,
      amount: "-750.00",
      merchantId: payee,
      description: "TRANSFERENCIA A MARIA GARCIA LOPEZ",
      key: "lloguer",
    });

    expect(await detectTransfers(ledgerId)).toBe(0);
    expect((await incomeAndExpenses([ledgerId], null, null)).expenses).toBe("750.00");
    const ranking = await merchantBreakdown([ledgerId], null, null);
    expect(ranking.some((part) => part.merchantName === "Maria Garcia Lopez")).toBe(true);
  });

  test("a traspas with no other leg stays spending", async () => {
    const [category] = await db
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.ledgerId, ledgerId),
          eq(categories.slug, "traspassos-traspas-entre-comptes-propis"),
        ),
      )
      .limit(1);

    await transaction({
      account: accountA,
      amount: "-400.00",
      categoryId: category?.id ?? null,
      categorySource: "user",
      key: "sol",
    });

    expect(await detectTransfers(ledgerId)).toBe(0);
    expect((await incomeAndExpenses([ledgerId], null, null)).expenses).toBe("400.00");
  });
});

/** The note on Informes: its amount, and what «Mostra'ls» lists for it. */
describe("the transfers Informes leaves out", () => {
  const from = fewerDays(60);

  test("a pair inside one espai is listed once, for what moved", async () => {
    const debit = await transaction({ account: accountA, amount: "-250.00" });
    await transaction({ account: accountB, amount: "250.00" });
    await detectTransfers(ledgerId);

    const { amount, transfers } = await leftOutTransfers([ledgerId], from, Today);
    expect(amount).toBe("250.00");
    expect(transfers.map((t) => [t.movement.id, t.amount, t.toAccount])).toEqual([
      [debit, "250.00", "uid-b"],
    ]);
  });

  test("money in and money out add up, and neither reaches the totals or the months", async () => {
    const calella = await otherWorkspace("calella");
    const there = { account: calella.accountId, ledger: calella.ledgerId };
    await transaction({ account: accountA, amount: "-400.00" });
    await transaction({ ...there, amount: "400.00" });
    await transaction({ account: accountA, amount: "100.00" });
    await transaction({ ...there, amount: "-100.00" });
    await transaction({ account: accountA, amount: "-30.00" });
    await detectTransfers(ledgerId);
    await detectTransfers(calella.ledgerId);

    const { amount, transfers } = await leftOutTransfers([ledgerId], from, Today);
    expect(amount).toBe("500.00");
    expect(transfers.map((t) => t.amount).toSorted()).toEqual(["100.00", "400.00"]);
    // The other espai's account is not named: this reader may have no access to it.
    expect(transfers.every((t) => t.toAccount === null)).toBe(true);
    expect(transfers.every((t) => t.movement.accountName === "uid-a")).toBe(true);

    const totals = await incomeAndExpenses([ledgerId], from, Today);
    expect([totals.income, totals.expenses]).toEqual(["0.00", "30.00"]);
    const months = await monthlySeries([ledgerId], from, Today);
    expect(months.map((m) => [m.income, m.expenses])).toEqual([["0.00", "30.00"]]);
  });

  test("a transfer outside the period is not in the note", async () => {
    await transaction({ account: accountA, amount: "-80.00", day: fewerDays(90) });
    await transaction({ account: accountB, amount: "80.00", day: fewerDays(90) });
    await detectTransfers(ledgerId);

    expect(await leftOutTransfers([ledgerId], from, Today)).toEqual({
      amount: "0.00",
      transfers: [],
    });
  });

  test("a hidden concept stays hidden in the list", async () => {
    const debit = await transaction({ account: accountA, amount: "-60.00" });
    await transaction({ account: accountB, amount: "60.00" });
    await detectTransfers(ledgerId);
    await db
      .update(transactions)
      .set({ displayDescription: "Regal" })
      .where(eq(transactions.id, debit));

    const { transfers } = await leftOutTransfers([ledgerId], from, Today);
    expect(transfers[0]?.movement.description).toBe("Regal");
  });
});

describe("a rule's counter", () => {
  test("nothing is lost even when two passes write to it at once", async () => {
    const [rule] = await db
      .insert(rules)
      .values({
        ledgerId,
        name: "prova",
        priority: 10,
        isActive: true,
        source: "user",
        conditions: [],
        setCategoryId: null,
        setMerchantId: null,
        setTags: [],
        matchCount: 0,
      })
      .returning();
    const id = rule?.id ?? 0;

    // Twenty increments at once, each on its own connection.
    await Promise.all(
      Array.from({ length: 20 }, () =>
        db
          .update(rules)
          .set({ matchCount: sql`${rules.matchCount} + 1` })
          .where(eq(rules.id, id)),
      ),
    );

    const [final] = await db.select().from(rules).where(eq(rules.id, id));
    expect(final?.matchCount).toBe(20);
  });
});
