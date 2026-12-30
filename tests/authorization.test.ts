/**
 * Full authorization flow: start, return from the bank and account creation.
 *
 * A port of `backend/tests/test_authorization_flow.py`. The bank is a local
 * server: no test goes outside. The RS256 key is generated on the fly,
 * because the client has to be able to really sign the JWT.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { checkDocument, formatViolations } from "htmx-contract";

import { db } from "../src/db/client.ts";
import {
  accounts,
  bankConnections,
  ledgers,
  syncRuns,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { config } from "../src/lib/config.ts";
import { app } from "../src/server.ts";
import { PASSWORD, signIn } from "./helpers.ts";
import { espaiUi } from "../src/lib/espai-color.ts";

const Session = {
  session_id: "sessio-abc",
  access: { valid_until: "2026-11-20T10:00:00.000Z" },
  aspsp: { name: "Santander", country: "ES" },
  accounts: [
    {
      uid: "uid-1",
      name: "Compte corrent",
      account_id: { iban: "ES9121000418450200051332" },
      currency: "EUR",
      cash_account_type: "CACC",
    },
    {
      uid: "uid-2",
      name: "Compte estalvi",
      account_id: { iban: "ES7620770024003102575766" },
      currency: "EUR",
      cash_account_type: "SVGS",
    },
  ],
};

/** The `config` is `as const` for the type, but the fields can be touched. */
const settings = config as {
  ebApplicationId: string;
  ebPrivateKey: string;
  ebApiOrigin: string;
  publicBaseUrl: string;
};

let bank: ReturnType<typeof Bun.serve> | undefined;
let calellaId = 0;
let adminSession = { cookie: "", csrf: "" };

async function keyRsaPem(): Promise<string> {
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
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const base64 = Buffer.from(pkcs8)
    .toString("base64")
    .replace(/(.{64})/g, "$1\n");
  return `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----\n`;
}

async function authorize(
  session: { cookie: string; csrf: string },
  body: Record<string, string>,
): Promise<Response> {
  return app.request("/connexions/autoritza", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: session.cookie,
      "X-CSRF-Token": session.csrf,
      "HX-Request": "true",
    },
    body: new URLSearchParams(body).toString(),
  });
}

async function bankCallback(params: Record<string, string>): Promise<Response> {
  return app.request(`/api/auth/callback?${new URLSearchParams(params).toString()}`);
}

async function connection() {
  const [row] = await db.select().from(bankConnections).limit(1);
  return row;
}

beforeAll(async () => {
  bank = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/auth") return Response.json({ url: "https://banc.example/sca?x=1" });
      if (path === "/sessions") return Response.json(Session);
      return new Response("no", { status: 404 });
    },
  });

  settings.ebApplicationId = "app-de-proves";
  settings.ebPrivateKey = await keyRsaPem();
  settings.ebApiOrigin = `http://127.0.0.1:${bank.port}`;
});

afterAll(async () => {
  await bank?.stop(true);
});

beforeEach(async () => {
  await db.delete(syncRuns);
  await db.delete(transactions);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  const workspaces = await db
    .insert(ledgers)
    .values(
      ["personal", "calella"].map((code, i) => ({
        code,
        name: code,
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position: i,
        isActive: true,
        alertRecipients: [],
      })),
    )
    .returning();
  calellaId = workspaces.find((e) => e.code === "calella")?.id ?? 0;

  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(users).values([
    {
      email: "admin@exemple.cat",
      fullName: "Admin",
      passwordHash,
      isAdmin: true,
      isActive: true,
    },
    {
      email: "anna@exemple.cat",
      fullName: "Anna",
      passwordHash,
      isAdmin: false,
      isActive: true,
    },
  ]);

  adminSession = await signIn("admin@exemple.cat");
});

describe("the bank cards", () => {
  async function pageWith(daysLeft: number, status: "active" | "expired" = "active") {
    await db.delete(bankConnections);
    const [bankRow] = await db
      .insert(bankConnections)
      .values({
        name: "Prova",
        aspspName: "Santander",
        aspspCountry: "ES",
        psuType: "personal",
        status,
        lastError: "",
        validUntil: new Date(Date.now() + daysLeft * 24 * 60 * 60 * 1000),
      })
      .returning();
    await db.insert(accounts).values({
      connectionId: bankRow?.id ?? 0,
      ledgerId: null,
      ebAccountUid: "uid-targeta",
      name: "Compte de prova",
      product: "",
      iban: "ES0000000000000000001330",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: { secret: "del banc" },
    });
    const res = await app.request("/administracio/bancs", {
      headers: { Cookie: adminSession.cookie },
    });
    return res.text();
  }

  test("the countdown is a warning from fifteen days, and not before", async () => {
    const far = await pageWith(16);
    expect(far).toContain("· 16 dies");
    expect(far).not.toContain("pill-warn");
    const near = await pageWith(15);
    expect(near).toContain("· 15 dies");
    expect(near).toContain("pill-warn");
    expect(await pageWith(1)).toContain("· 1 dia");
    // One that has already ended counts nothing down.
    expect(await pageWith(-3, "expired")).not.toContain("banc-consentiment");
  });

  test("the IBAN is masked, the bank's raw answer is not there, and the contract holds", async () => {
    const html = await pageWith(80);
    expect(html).toContain("ES00····1330");
    expect(html).not.toContain("ES0000000000000000001330");
    expect(html).not.toContain("del banc</");
    expect(html).not.toContain("secret");
    const violations = await checkDocument(html);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});

describe("the authorization flow", () => {
  test("the forms go through htmx, so they carry the session token", async () => {
    const res = await app.request("/administracio/bancs", {
      headers: { Cookie: adminSession.cookie },
    });
    expect(res.status).toBe(200);
    const html = await res.text();

    // A plain POST does not send the body's `hx-headers`, and the middleware
    // answers that the form has expired. Both buttons have to be htmx.
    expect(html).toContain('hx-post="/connexions/autoritza"');
    expect(html).not.toContain('action="/connexions/autoritza"');
    expect(html).toContain('hx-post="/sortida"');
  });

  test("a plain submit, without the token, is rejected", async () => {
    const res = await app.request("/connexions/autoritza", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: adminSession.cookie,
      },
      body: new URLSearchParams({ aspsp_name: "Santander" }).toString(),
    });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("El formulari ha caducat");
  });

  test("creates the accounts, with no workspace assigned", async () => {
    const res = await authorize(adminSession, { aspsp_name: "Santander" });

    // For HTMX, a redirect is a 204 with `HX-Redirect`: the bank's page cannot
    // go inside a `<div>`.
    expect(res.status).toBe(204);
    expect(res.headers.get("HX-Redirect")).toBe("https://banc.example/sca?x=1");

    const pending = await connection();
    expect(pending?.status).toBe("pending");
    const state = pending?.ebAuthState ?? "";
    expect(state).not.toBe("");

    const callbackResult = await bankCallback({ code: "codi-1", state: state });
    expect(callbackResult.status).toBe(303);
    expect(callbackResult.headers.get("location")).toContain("estat=ok");

    const active = await connection();
    expect(active?.status).toBe("active");
    expect(active?.ebSessionId).toBe("sessio-abc");
    expect(active?.validUntil).not.toBeNull();
    expect(active?.ebAuthState).toBeNull();

    const accountList = await db.select().from(accounts).orderBy(accounts.ebAccountUid);
    expect(accountList.map((c) => c.ebAccountUid)).toEqual(["uid-1", "uid-2"]);
    // The accounts arrive with no workspace: the user assigns it afterwards.
    expect(accountList.every((c) => c.ledgerId === null)).toBe(true);
  });

  test("an unknown state creates no session", async () => {
    const callbackResult = await bankCallback({ code: "codi-1", state: "inventat" });

    expect(callbackResult.status).toBe(303);
    expect(callbackResult.headers.get("location")).toContain("estat=error");
    expect(await connection()).toBeUndefined();
  });

  test("the bank may return an error", async () => {
    const callbackResult = await bankCallback({ error: "access_denied" });

    expect(callbackResult.status).toBe(303);
    expect(callbackResult.headers.get("location")).toContain("estat=error");
  });

  test("renewing the consent keeps the accounts and their workspace", async () => {
    await authorize(adminSession, { aspsp_name: "Santander" });
    const first = await connection();
    await bankCallback({ code: "codi-1", state: first?.ebAuthState ?? "" });

    await db
      .update(accounts)
      .set({ ledgerId: calellaId })
      .where(eq(accounts.ebAccountUid, "uid-1"));

    // A second authorization over the same connection, as when the consent expires.
    await authorize(adminSession, { connection_id: String(first?.id ?? 0) });
    const secondOne = await connection();
    await bankCallback({ code: "codi-2", state: secondOne?.ebAuthState ?? "" });

    const accountList = await db.select().from(accounts);
    expect(accountList.length).toBe(2);
    const uid1 = accountList.find((c) => c.ebAccountUid === "uid-1");
    expect(uid1?.ledgerId).toBe(calellaId);
  });
});

describe("who can manage the connections", () => {
  test("an ordinary user sees nothing of them", async () => {
    const anna = await signIn("anna@exemple.cat");

    // Here there is a change from the Python application, which answered 403:
    // now it is a 404, as with workspaces. Whoever is not, need not know it is there.
    expect(
      (await app.request("/connexions", { headers: { Cookie: anna.cookie } })).status,
    ).toBe(404);
    expect((await authorize(anna, {})).status).toBe(404);
    expect(await connection()).toBeUndefined();
  });
});
