/**
 * Deleting bank connections: what goes, and above all what stays.
 *
 * The bank is a local server that remembers what it was asked.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { checkDocument, formatViolations } from "htmx-contract";

import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  balances,
  bankConnections,
  categories,
  ledgers,
  recurringOccurrences,
  recurringSeries,
  syncRuns,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { config } from "../src/lib/config.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { addDays, todayLocal } from "../src/lib/time.ts";
import { app } from "../src/server.ts";
import { workspaceBalance } from "../src/services/balances.ts";
import { beginAuthorization, finishAuthorization } from "../src/services/consent.ts";
import { expectedFlow } from "../src/services/forecast.ts";
import { checkMissingBills } from "../src/services/recurring.ts";
import { PASSWORD, signIn } from "./helpers.ts";

const settings = config as {
  ebApplicationId: string;
  ebPrivateKey: string;
  ebApiOrigin: string;
};
const IBAN = "ES9121000418450200051332";

let bank: ReturnType<typeof Bun.serve> | undefined;
let bankFails = false;
let closedAtBank: string[] = [];
let bankAccounts: Record<string, unknown>[] = [];
let ledgerId = 0;
let admin = { cookie: "", csrf: "" };

beforeAll(async () => {
  bank = Bun.serve({
    port: 0,
    fetch(req) {
      const { pathname } = new URL(req.url);
      if (req.method === "DELETE") {
        closedAtBank.push(pathname);
        return bankFails ? new Response("no", { status: 500 }) : Response.json({});
      }
      if (pathname === "/auth") return Response.json({ url: "https://banc.example/sca" });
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
  const pem = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString(
    "base64",
  );
  settings.ebApplicationId = "app-de-proves";
  settings.ebPrivateKey = `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----\n`;
  settings.ebApiOrigin = `http://127.0.0.1:${bank.port}`;
});

afterAll(async () => {
  await bank?.stop(true);
});

async function connect(
  name: string,
  values: Partial<typeof bankConnections.$inferInsert> = {},
) {
  const [row] = await db
    .insert(bankConnections)
    .values({
      name,
      aspspName: name,
      aspspCountry: "ES",
      psuType: "personal",
      status: "active",
      ebSessionId: `sessio-${name}`,
      lastError: "",
      ...values,
    })
    .returning();
  if (!row) throw new Error("connexió");
  return row;
}

/** An account in the espai, with a balance and one movement. */
async function account(connectionId: number, uid: string, iban = IBAN) {
  const [row] = await db
    .insert(accounts)
    .values({
      connectionId,
      ledgerId,
      ebAccountUid: uid,
      name: `Compte ${uid}`,
      product: "",
      iban,
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  if (!row) throw new Error("compte");
  await db.insert(balances).values({
    accountId: row.id,
    balanceType: "CLBD",
    amount: "100.00",
    currency: "EUR",
    referenceDate: todayLocal(),
    fetchedAt: new Date(),
  });
  const [movement] = await db
    .insert(transactions)
    .values({
      accountId: row.id,
      ledgerId,
      dedupKey: `clau-${uid}`,
      source: "enablebanking",
      bookingDate: addDays(todayLocal(), -35),
      amount: "-20.00",
      currency: "EUR",
      status: "booked",
      description: "Rebut de la llum",
      normalizedDescription: "REBUT DE LA LLUM",
      counterparty: "",
      bankTransactionCode: "",
      merchantId: null,
      categoryId: null,
      categorySource: "none",
      needsReview: false,
      transferGroupId: null,
      notes: "la meva nota",
      tags: [],
      isExcluded: false,
      raw: {},
    })
    .returning();
  return { id: row.id, movementId: movement?.id ?? 0 };
}

beforeEach(async () => {
  bankFails = false;
  closedAtBank = [];
  bankAccounts = [];
  await db.delete(alerts);
  await db.delete(recurringSeries);
  await db.delete(syncRuns);
  await db.delete(transactions);
  await db.delete(accounts);
  await db.delete(bankConnections);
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

  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(users).values(
    ["admin", "anna"].map((name) => ({
      email: `${name}@exemple.cat`,
      fullName: name,
      passwordHash,
      isAdmin: name === "admin",
      isActive: true,
    })),
  );
  admin = await signIn("admin@exemple.cat");
});

function remove(ids: number[], session = admin) {
  return app.request("/connexions/esborra", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: session.cookie,
      "X-CSRF-Token": session.csrf,
      "HX-Request": "true",
    },
    body: new URLSearchParams(ids.map((id) => ["id", String(id)])).toString(),
  });
}

const get = (path: string, session = admin) =>
  app.request(path, { headers: { Cookie: session.cookie, "HX-Request": "true" } });
const byId = async (id: number) =>
  (await db.select().from(bankConnections).where(eq(bankConnections.id, id)))[0];

describe("deleting a connection", () => {
  test("the movements stay, the balance stops counting and the bank is told", async () => {
    const santander = await connect("Santander", { ebAuthState: "secret" });
    const { id, movementId } = await account(santander.id, "a");
    await db.insert(alerts).values({
      ledgerId: null,
      type: "sync_failed",
      severity: "warning",
      status: "new",
      dedupKey: `sync-failed:${santander.id}`,
      title: "ha fallat",
      body: "",
      payload: {},
    });
    expect(JSON.stringify(await workspaceBalance(ledgerId))).toContain("100");

    const res = await remove([santander.id]);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain(`connexio-${santander.id}`);
    expect(html).toContain("Els moviments es conserven");

    expect(await db.select().from(transactions)).toMatchObject([
      { id: movementId, accountId: id, ledgerId, notes: "la meva nota" },
    ]);
    expect(await db.select().from(accounts)).toMatchObject([{ id, ledgerId, isActive: false }]);
    expect(await byId(santander.id)).toMatchObject({
      status: "revoked",
      ebSessionId: null,
      ebAuthState: null,
    });
    expect((await db.select().from(alerts))[0]?.status).toBe("resolved");
    expect(closedAtBank).toEqual(["/sessions/sessio-Santander"]);
    expect(JSON.stringify(await workspaceBalance(ledgerId))).not.toContain("100");
  });

  test("a bank that does not answer does not keep it alive", async () => {
    bankFails = true;
    const santander = await connect("Santander");
    await account(santander.id, "a");
    expect((await remove([santander.id])).status).toBe(200);
    expect((await byId(santander.id))?.status).toBe("revoked");
  });

  test("one that never got an account leaves nothing behind", async () => {
    const pending = await connect("CaixaBank", { status: "pending", ebSessionId: null });
    expect((await remove([pending.id])).status).toBe(200);
    expect(await byId(pending.id)).toBeUndefined();
    expect(closedAtBank).toEqual([]);
  });

  test("a group goes at once and leaves the others alone", async () => {
    const one = await connect("Santander");
    const two = await connect("BBVA");
    const other = await connect("CaixaBank");
    await account(one.id, "a");
    await account(two.id, "b", "ES7620770024003102575766");
    await account(other.id, "c", "ES0000000000000000000001");
    const html = await (await remove([one.id, two.id])).text();
    expect(html).toContain("2 connexions esborrades");
    expect(html).toContain(`connexio-${other.id}`);
    expect((await byId(other.id))?.status).toBe("active");
    expect(await db.select().from(transactions)).toHaveLength(3);
  });

  test("all or none: with one importing, or one that is not there, nothing goes", async () => {
    const one = await connect("Santander");
    const busy = await connect("BBVA");
    await db.insert(syncRuns).values({
      connectionId: busy.id,
      trigger: "manual",
      status: "running",
      startedAt: new Date(),
      accountsSynced: 0,
      transactionsInserted: 0,
      transactionsUpdated: 0,
      error: "",
    });
    expect((await remove([one.id, busy.id])).status).toBe(409);
    expect((await remove([one.id, 999_999])).status).toBe(404);
    expect((await remove([])).status).toBe(422);
    expect((await byId(one.id))?.status).toBe("active");
  });

  test("a deleted one can be neither synced, renewed nor deleted again", async () => {
    const santander = await connect("Santander");
    await account(santander.id, "a");
    await remove([santander.id]);
    expect((await remove([santander.id])).status).toBe(404);
    const [user] = await db.select().from(users).limit(1);
    await expect(
      beginAuthorization({ connectionId: santander.id, userId: user?.id ?? 0 }),
    ).rejects.toThrow("no existeix");
  });

  test("only an administrator of the installation", async () => {
    const santander = await connect("Santander");
    const anna = await signIn("anna@exemple.cat");
    expect((await remove([santander.id], anna)).status).not.toBe(200);
    expect((await get("/connexions/fragment/esborra?id=1", anna)).status).not.toBe(200);
    expect((await byId(santander.id))?.status).toBe("active");
  });
});

describe("the question before", () => {
  test("it says what stays and how much, without the IBAN", async () => {
    const santander = await connect("Santander");
    await account(santander.id, "a");
    const html = await (
      await get(`/connexions/fragment/esborra?targeta=${santander.id}&id=${santander.id}`)
    ).text();
    expect(html).toContain(`id="esborra-${santander.id}"`);
    expect(html).toContain("1 compte, 1 moviment importat");
    expect(html).toContain("Els moviments es conserven");
    expect(html).not.toContain(IBAN);
  });

  test("the page with several keeps the contract, and one alone has nothing to mark", async () => {
    const one = await connect("Santander");
    await account(one.id, "a");
    expect(await (await get("/administracio/bancs")).text()).not.toContain("bancs-seleccio");
    await connect("BBVA");
    const res = await app.request("/administracio/bancs", {
      headers: { Cookie: admin.cookie },
    });
    const html = await res.text();
    expect(html).toContain('form="bancs-seleccio"');
    const violations = await checkDocument(html);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});

describe("connecting the bank again", () => {
  async function reconnect() {
    const [user] = await db.select().from(users).limit(1);
    const { connectionId } = await beginAuthorization({
      aspspName: "Santander",
      userId: user?.id ?? 0,
    });
    const row = await byId(connectionId);
    await finishAuthorization("codi", row?.ebAuthState ?? "");
    return connectionId;
  }
  const fromBank = (uid: string, type = "CACC") => ({
    uid,
    name: "Compte corrent",
    account_id: { iban: IBAN },
    currency: "EUR",
    cash_account_type: type,
  });

  test("the account comes back with its espai and history, though its uid is another", async () => {
    const santander = await connect("Santander");
    const { id } = await account(santander.id, "vell");
    await remove([santander.id]);
    bankAccounts = [fromBank("nou")];
    const connectionId = await reconnect();
    expect(await db.select().from(accounts)).toMatchObject([
      { id, connectionId, ledgerId, isActive: true, ebAccountUid: "nou" },
    ]);
    // What was closed does not show up again next to the new one.
    const html = await (await get("/administracio/bancs")).text();
    expect(html).not.toContain(`connexio-${santander.id}"`);
    expect(html).toContain(`connexio-${connectionId}"`);
  });

  test("another open connection's account is not taken, nor a card for its account", async () => {
    const santander = await connect("Santander");
    const { id } = await account(santander.id, "vell");
    bankAccounts = [fromBank("nou")];
    await reconnect();
    expect((await db.select().from(accounts)).find((row) => row.id === id)).toMatchObject({
      connectionId: santander.id,
      ebAccountUid: "vell",
    });
    await remove([santander.id]);
    bankAccounts = [fromBank("targeta", "CARD")];
    await reconnect();
    expect(await db.select().from(accounts)).toHaveLength(3);
  });
});

test("a bill of a closed account is neither awaited nor forecast", async () => {
  const santander = await connect("Santander");
  const { movementId } = await account(santander.id, "a");
  const [category] = await db
    .insert(categories)
    .values({
      ledgerId,
      name: "Llum",
      slug: "llum",
      kind: "expense",
      parentId: null,
      color: "#000000",
      icon: "",
      isSystem: false,
      position: 0,
    })
    .returning();
  const [series] = await db
    .insert(recurringSeries)
    .values({
      ledgerId,
      signature: "llum",
      label: "Llum",
      categoryId: category?.id ?? 0,
      cadence: "monthly",
      expectedAmount: "-20.00",
      amountTolerance: "2.00",
      amountMode: "exact",
      intervalDays: 30,
      confidence: 1,
      occurrencesCount: 3,
      firstSeenDate: addDays(todayLocal(), -95),
      lastSeenDate: addDays(todayLocal(), -35),
      nextExpectedDate: addDays(todayLocal(), -6),
      status: "active",
      includeInForecast: true,
    })
    .returning();
  await db.insert(recurringOccurrences).values({
    seriesId: series?.id ?? 0,
    transactionId: movementId,
    occurredOn: addDays(todayLocal(), -35),
    amount: "-20.00",
  });

  const horizon = addDays(todayLocal(), 60);
  await checkMissingBills(ledgerId);
  expect((await db.select().from(alerts))[0]?.status).toBe("new");
  expect((await expectedFlow(ledgerId, horizon)).events.length).toBeGreaterThan(0);

  await remove([santander.id]);
  await checkMissingBills(ledgerId);
  expect((await db.select().from(alerts))[0]?.status).toBe("resolved");
  expect((await expectedFlow(ledgerId, horizon)).events).toEqual([]);
});
