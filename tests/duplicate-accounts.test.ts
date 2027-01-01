/**
 * The copies of an account that renewing the consent used to leave, and how
 * they are put back together.
 *
 * The bank is a local server that gives new uids on every session, as Enable
 * Banking does.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asc, eq, sql } from "drizzle-orm";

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
  syncRuns,
  transactions,
  utilityBills,
} from "../src/db/schema/index.ts";
import { config } from "../src/lib/config.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { parseTransaction } from "../src/lib/enablebanking/parsing.ts";
import { workspaceBalance } from "../src/services/balances.ts";
import { beginAuthorization, finishAuthorization } from "../src/services/consent.ts";
import {
  findDuplicates,
  joinedState,
  joinGroup,
  planJoin,
} from "../src/services/duplicate-accounts.ts";
import { saveTransactions } from "../src/services/import.ts";
import { seedCategories } from "../src/services/seed.ts";

const settings = config as {
  ebApplicationId: string;
  ebPrivateKey: string;
  ebApiOrigin: string;
};
const IBAN = "ES9121000418450200051332";
const OTHER = "ES7620770024003102575766";

let bank: ReturnType<typeof Bun.serve> | undefined;
let bankAccounts: Record<string, unknown>[] = [];
let liveSession: string[] = [];
let ledgerId = 0;
let connectionId = 0;

beforeAll(async () => {
  bank = Bun.serve({
    port: 0,
    fetch(req) {
      const { pathname } = new URL(req.url);
      if (pathname === "/auth") return Response.json({ url: "https://banc.example/sca" });
      if (req.method === "GET") return Response.json({ accounts: liveSession });
      return Response.json({
        session_id: `sessio-${crypto.randomUUID()}`,
        access: { valid_until: "2027-11-20T10:00:00.000Z" },
        accounts: bankAccounts,
      });
    },
  });
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pem = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  settings.ebApplicationId = "app-de-proves";
  settings.ebPrivateKey = `-----BEGIN PRIVATE KEY-----\n${pem.toString("base64")}\n-----END PRIVATE KEY-----\n`;
  settings.ebApiOrigin = `http://127.0.0.1:${bank.port}`;
});

afterAll(async () => {
  await bank?.stop(true);
});

beforeEach(async () => {
  bankAccounts = [];
  liveSession = [];
  await db.delete(alerts);
  await db.delete(recurringSeries);
  await db.delete(syncRuns);
  await db.delete(transactions);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(ledgers);

  ledgerId = await espai("personal");
  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "Santander",
      aspspName: "Santander",
      aspspCountry: "ES",
      psuType: "personal",
      ebSessionId: "sessio-viva",
      status: "active",
      lastError: "",
    })
    .returning();
  connectionId = connection?.id ?? 0;
});

async function espai(code: string): Promise<number> {
  const [row] = await db
    .insert(ledgers)
    .values({
      code,
      name: code,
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
  await seedCategories(row?.id ?? 0);
  return row?.id ?? 0;
}

async function copy(uid: string, over: Partial<typeof accounts.$inferInsert> = {}) {
  const [row] = await db
    .insert(accounts)
    .values({
      connectionId,
      ledgerId: null,
      ebAccountUid: uid,
      name: "Compte",
      product: "",
      iban: IBAN,
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: { uid },
      ...over,
    })
    .returning();
  if (!row) throw new Error("compte");
  return row;
}

/** What the bank says of a movement. `ref` survives from one session to the next. */
const entry = (day: string, amount: string, ref: string | null, status = "BOOK") => ({
  status,
  entry_reference: ref,
  transaction_amount: { amount, currency: "EUR" },
  credit_debit_indicator: "DBIT",
  booking_date: day,
  remittance_information: [`COMPRA BOTIGA ${amount}`],
});

const feed = (account: typeof accounts.$inferSelect, entries: Record<string, unknown>[]) =>
  saveTransactions(
    account,
    entries.map(parseTransaction).filter((item) => item !== null),
  );

const balance = (accountId: number, amount: string, day: string, fetched = day) =>
  db.insert(balances).values({
    accountId,
    balanceType: "CLBD",
    amount,
    currency: "EUR",
    referenceDate: day,
    fetchedAt: new Date(`${fetched}T06:30:00Z`),
  });

const stored = () => db.select().from(accounts).orderBy(asc(accounts.id));
const movements = () =>
  db.select().from(transactions).orderBy(asc(transactions.bookingDate), asc(transactions.id));

async function renew() {
  await beginAuthorization({ connectionId, userId: 0 });
  const [row] = await db
    .select()
    .from(bankConnections)
    .where(eq(bankConnections.id, connectionId));
  await finishAuthorization("codi", row?.ebAuthState ?? "");
}

const fromBank = (uid: string, iban = IBAN) => ({
  uid,
  name: "Compte",
  account_id: { iban },
  currency: "EUR",
  cash_account_type: "CACC",
});

describe("renewing the consent", () => {
  test("new uids every time, and always the same accounts", async () => {
    bankAccounts = [fromBank("a1"), fromBank("b1", OTHER)];
    await renew();
    const before = await stored();
    await db.update(accounts).set({ ledgerId });
    for (const n of [2, 3]) {
      bankAccounts = [fromBank(`b${n}`, OTHER), fromBank(`a${n}`)];
      await renew();
    }
    const after = await stored();
    expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
    expect(after.map((row) => row.ebAccountUid)).toEqual(["a3", "b3"]);
    expect(after.every((row) => row.ledgerId === ledgerId && row.isActive)).toBe(true);
  });

  test("with copies already there it takes the one with an espai and adds none", async () => {
    const worked = await copy("vell", { ledgerId });
    const idle = await copy("mig");
    bankAccounts = [fromBank("nou")];
    await renew();
    expect(await stored()).toMatchObject([
      { id: worked.id, ebAccountUid: "nou", isActive: true, ledgerId },
      { id: idle.id, ebAccountUid: "mig", isActive: false },
    ]);
  });

  test("one that is no longer shared is closed, and comes back when it is", async () => {
    const one = await copy("a1", { ledgerId });
    const two = await copy("b1", { ledgerId, iban: OTHER });
    bankAccounts = [fromBank("a2")];
    await renew();
    expect((await stored()).map((row) => row.isActive)).toEqual([true, false]);
    bankAccounts = [fromBank("a3"), fromBank("b3", OTHER)];
    await renew();
    expect(await stored()).toMatchObject([
      { id: one.id, isActive: true },
      { id: two.id, isActive: true, ledgerId, ebAccountUid: "b3" },
    ]);
  });

  test("a session with no accounts closes nothing", async () => {
    await copy("a1", { ledgerId });
    await renew();
    expect(await stored()).toMatchObject([{ isActive: true }]);
  });
});

describe("joining the copies", () => {
  test("three copies become one, with the espai, the work and the live uid", async () => {
    const first = await copy("u1", { ledgerId });
    await feed(first, [
      entry("2026-06-01", "10.00", "r1"),
      entry("2026-07-01", "20.00", "r2"),
      entry("2026-07-01", "20.00", "r2bis"),
      entry("2026-09-01", "30.00", null, "PDNG"),
      entry("2026-09-02", "99.00", null, "PDNG"),
    ]);
    const second = await copy("u2");
    await feed(second, [
      entry("2026-07-01", "20.00", "r2"),
      entry("2026-08-01", "25.00", "r3"),
    ]);
    const third = await copy("u3");
    await feed(third, [
      entry("2026-07-01", "20.00", "r2"),
      entry("2026-07-01", "20.00", "r2bis"),
      entry("2026-08-01", "25.00", "r3"),
      entry("2026-09-03", "30.00", "r4"),
      entry("2026-12-01", "40.00", "r5"),
    ]);
    liveSession = ["u3"];
    await balance(first.id, "500.00", "2026-09-02");
    await balance(third.id, "100.00", "2026-12-01");

    // What a person decided on the old copy, one on a booked and one on a pending.
    const [food] = await db.select().from(categories).where(eq(categories.ledgerId, ledgerId));
    const old = await movements();
    const mine = old.filter((m) => m.accountId === first.id);
    const waiting = mine.find((m) => m.amount === "-30.00");
    for (const id of [mine[0]?.id ?? 0, waiting?.id ?? 0]) {
      await db
        .update(transactions)
        .set({ categoryId: food?.id, categorySource: "user", notes: "meva" })
        .where(eq(transactions.id, id));
    }

    const { groups, skipped } = await findDuplicates();
    expect(skipped).toEqual([]);
    expect(groups).toHaveLength(1);
    const [group] = groups;
    if (!group) throw new Error("grup");
    expect(group.iban).not.toBe(IBAN);

    const untouched = await movements();
    const plan = await planJoin(group);
    expect(await movements()).toEqual(untouched);
    expect(plan).toMatchObject({
      staysId: first.id,
      liveId: third.id,
      before: 12,
      after: 6,
      stale: 1,
      doubtful: [],
    });

    await joinGroup(group);

    expect(await stored()).toMatchObject([
      {
        id: first.id,
        ledgerId,
        ebAccountUid: "u3",
        isActive: true,
        historyStartDate: "2026-06-01",
        lastBookedDate: "2026-12-01",
      },
    ]);
    const left = await movements();
    expect(left).toHaveLength(plan.after);
    expect(left.map((m) => m.entryReference)).toEqual(["r1", "r2", "r2bis", "r3", "r4", "r5"]);
    expect(left.every((m) => m.accountId === first.id && m.ledgerId === ledgerId)).toBe(true);
    expect(left[0]).toMatchObject({ categoryId: food?.id, categorySource: "user" });
    // The pending one that was settled is still the row a person worked on.
    expect(left[4]).toMatchObject({
      id: waiting?.id,
      status: "booked",
      categorySource: "user",
      notes: "meva",
    });
    expect((await workspaceBalance(ledgerId)).total).toBe("100.00");
    expect(await db.select().from(balances)).toHaveLength(2);

    // Importing again finds everything, and there is nothing left to join.
    const [now] = await stored();
    if (!now) throw new Error("compte");
    const again = await feed(now, [
      entry("2026-07-01", "20.00", "r2"),
      entry("2026-07-01", "20.00", "r2bis"),
      entry("2026-12-01", "40.00", "r5"),
    ]);
    expect(again.inserted).toBe(0);
    expect((await findDuplicates()).groups).toEqual([]);
  });

  test("what the bank booked again, or left without a reference, is joined; the rest is said", async () => {
    const old = await copy("u1", { ledgerId });
    await feed(old, [
      entry("2026-10-01", "1.00", "tall"),
      entry("2026-10-05", "5.00", "r5"),
      entry("2026-11-01", "20.00", "diumenge"),
      entry("2026-11-06", "33.00", "perdut"),
    ]);
    // The same purchase as r5, given first without a reference and another text.
    await feed(old, [
      { ...entry("2026-10-05", "5.00", null), remittance_information: ["COMPRA PROVISIONAL"] },
    ]);
    const live = await copy("u2");
    await feed(live, [
      entry("2026-10-01", "2.00", "r1"),
      entry("2026-10-05", "5.00", "r5"),
      entry("2026-11-02", "20.00", "dilluns"),
      entry("2026-11-09", "34.00", "r9"),
    ]);
    liveSession = ["u2"];
    await balance(old.id, "100.00", "2026-10-02");
    await balance(live.id, "41.00", "2026-12-01");
    await db
      .update(transactions)
      .set({ notes: "meva" })
      .where(eq(transactions.amount, "-20.00"));
    await db
      .update(transactions)
      .set({ tags: ["eco"] })
      .where(eq(transactions.description, "COMPRA PROVISIONAL"));

    const [group] = (await findDuplicates()).groups;
    if (!group) throw new Error("grup");
    const plan = await planJoin(group);
    expect(plan).toMatchObject({
      before: 9,
      after: 6,
      repeated: 3,
      doubtful: [{ day: "2026-11-06", amount: "-33.00" }],
      // What the doubtful one adds: without it, the balance would match.
      gap: { from: "2026-10-02", to: "2026-12-01", amount: "33.00" },
    });

    await joinGroup(group);
    const left = await movements();
    expect(left.map((m) => m.entryReference).toSorted()).toEqual(
      ["dilluns", "perdut", "r1", "r5", "r9", "tall"].toSorted(),
    );
    expect(left.find((m) => m.entryReference === "dilluns")).toMatchObject({
      bookingDate: "2026-11-02",
      notes: "meva",
    });
    expect(left.find((m) => m.entryReference === "r5")?.tags).toEqual(["eco"]);
  });

  test("a reference the bank gave to another movement does not join the two", async () => {
    const old = await copy("u1", { ledgerId });
    await feed(old, [
      entry("2026-10-01", "1.00", "tall"),
      entry("2026-10-23", "1.97", "n1"),
      entry("2026-10-23", "29.00", "n2"),
      entry("2026-10-23", "893.00", "n3"),
      entry("2026-10-23", "17.00", "n4"),
    ]);
    await db
      .update(transactions)
      .set({ notes: sql`'nota ' || ${transactions.amount}` })
      .where(eq(transactions.accountId, old.id));
    // The same day, numbered again: two are gone and the others move up.
    const live = await copy("u2");
    const day = [entry("2026-10-23", "893.00", "n1"), entry("2026-10-23", "17.00", "n2")];
    await feed(live, [entry("2026-10-01", "1.00", "tall"), ...day]);
    // An older dead copy, that still has the first numbering.
    const older = await copy("u0");
    await feed(older, [
      entry("2026-10-01", "1.00", "tall"),
      entry("2026-10-23", "1.97", "n1"),
      entry("2026-10-23", "893.00", "n3"),
    ]);
    liveSession = ["u2"];
    await balance(old.id, "1000.00", "2026-10-02");
    await balance(live.id, "90.00", "2026-12-01");

    const [group] = (await findDuplicates()).groups;
    if (!group) throw new Error("grup");
    const plan = await planJoin(group);
    expect(plan.doubtful.map((m) => m.amount).toSorted()).toEqual(["-1.97", "-29.00"]);
    await joinGroup(group);

    expect(await joinedState(old.id)).toEqual({ after: plan.after, gap: plan.gap });
    const left = await movements();
    expect(left).toHaveLength(5);
    // Each one is still itself: amount, text and note.
    for (const m of left) {
      expect(m.notes).toBe(`nota ${m.amount}`);
      expect(m.description).toContain(m.amount.slice(1));
    }
    const refs = Object.fromEntries(left.map((m) => [m.amount, m.entryReference]));
    expect(refs).toEqual({
      "-1.00": "tall",
      "-893.00": "n1",
      "-17.00": "n2",
      "-1.97": null,
      "-29.00": null,
    });

    const [now] = await stored();
    if (!now) throw new Error("compte");
    expect(await feed(now, day)).toMatchObject({ inserted: 0, updatedCount: 0 });
  });

  test("two copies in the same espai keep what a person decided on the one that goes", async () => {
    const first = await copy("u1", { ledgerId });
    await feed(first, [entry("2026-07-01", "20.00", "r1"), entry("2026-07-02", "21.00", "r2")]);
    const second = await copy("u2", { ledgerId });
    await feed(second, [entry("2026-07-01", "20.00", "r1")]);
    liveSession = ["u2"];
    const [food, rent] = await db
      .select()
      .from(categories)
      .where(eq(categories.ledgerId, ledgerId));
    const set = (accountId: number, categoryId: number | undefined, tags: string[]) =>
      db
        .update(transactions)
        .set({ categoryId, categorySource: "user", tags, transferGroupId: `g${accountId}` })
        .where(eq(transactions.accountId, accountId));
    await set(first.id, food?.id, ["un"]);
    await db
      .update(transactions)
      .set({ categoryId: rent?.id, categorySource: "rule" })
      .where(eq(transactions.dedupKey, "ref:r1"));
    await set(second.id, food?.id, ["dos"]);

    const copied = (await movements()).find((m) => m.accountId === second.id);
    await db.insert(utilityBills).values({ transactionId: copied?.id ?? 0, quantity: "12.5" });

    const [group] = (await findDuplicates()).groups;
    if (!group) throw new Error("grup");
    await joinGroup(group);
    const [joined] = await movements();
    expect(await movements()).toHaveLength(2);
    expect(joined).toMatchObject({ categoryId: food?.id, categorySource: "user" });
    expect(joined?.tags.toSorted()).toEqual(["dos", "un"]);
    expect(await db.select().from(utilityBills)).toMatchObject([
      { transactionId: joined?.id, quantity: "12.500" },
    ]);
    // A pair whose other leg went with the copy is not left half paired.
    const groupsLeft = (await movements()).map((m) => m.transferGroupId).filter(Boolean);
    expect(groupsLeft.length === 0 || groupsLeft.length === 2).toBe(true);
  });

  test("every table that hangs from a movement is one the join knows about", async () => {
    // They all cascade: a new one that is not carried over in `joinMovement`
    // would lose its rows in silence.
    const rows = await db.execute(sql`
      select conrelid::regclass::text as name from pg_constraint
       where contype = 'f' and confrelid = 'transactions'::regclass order by 1`);
    expect(rows.map((row) => row.name)).toEqual([
      "chat_action_items",
      "expense_covers",
      "expense_covers",
      "recurring_occurrences",
      "utility_bills",
    ]);
  });

  test("what cannot be told apart is left alone and said", async () => {
    const calella = await espai("calella");
    await copy("u1", { ledgerId });
    await copy("u2", { ledgerId: calella });
    await copy("t1", { iban: OTHER, cashAccountType: "CARD" });
    await copy("t2", { iban: OTHER, cashAccountType: "CARD" });
    const { groups, skipped } = await findDuplicates();
    expect(groups).toEqual([]);
    expect(skipped).toHaveLength(2);
  });

  test("when the bank recognises none of them, nothing is joined", async () => {
    await copy("u1", { ledgerId });
    await copy("u2");
    liveSession = ["un-altre"];
    expect(await findDuplicates()).toMatchObject({ groups: [], skipped: [{}] });
  });
});
