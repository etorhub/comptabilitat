/**
 * Sample data: it has to leave the application in a state where everything
 * can be looked at. A port of `backend/tests/test_demo.py`.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { and, count, eq, gt, isNull } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  balances,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringSeries,
  rules,
  syncRuns,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { fillForTests, type DemoSummary } from "../src/services/demo.ts";
import { app } from "../src/server.ts";

let summary: DemoSummary;

/** The demo takes a while; it is generated once and every test looks at it. */
beforeAll(async () => {
  await db.delete(alerts);
  await db.delete(balances);
  await db.delete(syncRuns);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(rules);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  summary = await fillForTests();
  // Eighteen months of transactions in three workspaces: it does not fit in the default 5 s.
}, 120_000);

describe("the users", () => {
  test("there are three, with different access", async () => {
    const rows = await db
      .select({ email: users.email, code: ledgers.code })
      .from(userLedgerPermissions)
      .innerJoin(users, eq(users.id, userLedgerPermissions.userId))
      .innerJoin(ledgers, eq(ledgers.id, userLedgerPermissions.ledgerId));

    const access = new Map<string, string[]>();
    for (const row of rows) {
      access.set(row.email, [...(access.get(row.email) ?? []), row.code].toSorted());
    }

    expect(access.get("demo@exemple.cat")).toEqual(["calella", "pardals", "personal"]);
    expect(access.get("parella@exemple.cat")).toEqual(["pardals"]);
    expect(access.get("sogra@exemple.cat")).toEqual(["calella"]);
  });

  test("the demo user can sign in and sees the three workspaces", async () => {
    const getLogin = await app.request("/entrada");
    const loginHtml = await getLogin.text();
    const seedCookie = (getLogin.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const field = /name="_csrf" value="([^"]+)"/.exec(loginHtml)?.[1] ?? "";

    const res = await app.request("/entrada", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: seedCookie },
      body: new URLSearchParams({
        _csrf: field,
        email: summary.user ?? "",
        password: summary.password ?? "",
      }).toString(),
    });

    expect(res.status).toBe(303);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    // The sidebar picker has to carry all three workspaces.
    const page = await app.request("/e/personal", { headers: { Cookie: cookie } });
    const body = await page.text();
    expect(page.status).toBe(200);
    for (const code of ["personal", "calella", "pardals"]) {
      expect(body).toContain(`href="/e/${code}"`);
    }
  });
});

describe("the data", () => {
  test("there are transactions, accounts and recurring series in the three workspaces", async () => {
    expect(summary.state).toBe("fet");
    expect(summary.transactionList ?? 0).toBeGreaterThan(200);
    expect(summary.accountList).toBe(3);

    const [accountCount] = await db.select({ n: count() }).from(accounts);
    expect(accountCount?.n).toBe(3);

    const workspacesWithTransactions = new Set(
      (await db.select({ ledgerId: transactions.ledgerId }).from(transactions)).map(
        (t) => t.ledgerId,
      ),
    );
    expect(workspacesWithTransactions.size).toBe(3);

    // The recurring direct debits are what feeds the forecast.
    const [nSeries] = await db.select({ n: count() }).from(recurringSeries);
    expect(nSeries?.n ?? 0).toBeGreaterThanOrEqual(5);
  });

  test("the transactions end up classified", async () => {
    const [without] = await db
      .select({ n: count() })
      .from(transactions)
      .where(and(isNull(transactions.categoryId), isNull(transactions.transferGroupId)));

    expect(without?.n).toBe(0);
  });

  test("each workspace has income and a tag, and Personal has a review queue", async () => {
    const income = await db
      .select({ code: ledgers.code })
      .from(transactions)
      .innerJoin(ledgers, eq(ledgers.id, transactions.ledgerId))
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(and(gt(transactions.amount, "0"), eq(categories.kind, "income")));
    expect(new Set(income.map((row) => row.code))).toEqual(
      new Set(["calella", "pardals", "personal"]),
    );

    const tagged = await db
      .select({ code: ledgers.code, tags: transactions.tags })
      .from(transactions)
      .innerJoin(ledgers, eq(ledgers.id, transactions.ledgerId));
    const tagsByCode = new Map<string, Set<string>>();
    for (const row of tagged) {
      for (const tag of row.tags) {
        const set = tagsByCode.get(row.code) ?? new Set<string>();
        set.add(tag);
        tagsByCode.set(row.code, set);
      }
    }
    expect(tagsByCode.get("personal")?.has("vacances")).toBe(true);
    expect(tagsByCode.get("calella")?.has("casa")).toBe(true);
    expect(tagsByCode.get("pardals")?.has("casament")).toBe(true);

    const [pendingReview] = await db
      .select({ n: count() })
      .from(transactions)
      .innerJoin(ledgers, eq(ledgers.id, transactions.ledgerId))
      .where(and(eq(ledgers.code, "personal"), eq(transactions.needsReview, true)));
    expect(pendingReview?.n ?? 0).toBeGreaterThan(0);
  });

  test("the detectors leave the alerts the pages show", async () => {
    const rows = await db
      .select({ type: alerts.type, code: ledgers.code })
      .from(alerts)
      .innerJoin(ledgers, eq(ledgers.id, alerts.ledgerId));

    expect(rows).toContainEqual({ type: "recurring_missing", code: "personal" });
    expect(rows).toContainEqual({ type: "recurring_amount_change", code: "calella" });
    expect(rows).toContainEqual({ type: "projected_overdraft", code: "calella" });
    expect(rows).toContainEqual({ type: "utility_spike", code: "pardals" });
  });
});

describe("running it again", () => {
  test("does not trample the data that is already there", async () => {
    const [before] = await db.select({ n: count() }).from(transactions);

    const secondOne = await fillForTests();

    expect(secondOne.state).toContain("ja hi havia dades");
    const [after] = await db.select({ n: count() }).from(transactions);
    expect(after?.n).toBe(before?.n ?? -1);
    const [userCount] = await db.select({ n: count() }).from(users);
    expect(userCount?.n).toBe(3);
  });
});
