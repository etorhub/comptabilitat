/**
 * The espai's settings: each one saves on its own.
 *
 * What is at stake is that a request carries a single field, so it must change
 * that column and leave the others as they were.
 */

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { checkDocument, formatViolations } from "htmx-contract";

import { db } from "../src/db/client.ts";
import {
  accounts,
  balances,
  bankConnections,
  ledgers,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

const URL = "/e/personal/configuracio";
const STORED = {
  name: "Personal",
  description: "Comptabilitat personal",
  color: "#2563EB",
  colorUi: "#2563EB",
  overdraftThreshold: "-50.00",
  alertRecipients: ["avisos@exemple.cat"],
  kind: "personal" as const,
  savingsEnabled: false,
};

let ledgerId = 0;
let admin: Session;
let viewer: Session;

beforeAll(async () => {
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  const [ledger] = await db
    .insert(ledgers)
    .values({ code: "personal", currency: "EUR", position: 0, isActive: true, ...STORED })
    .returning();
  ledgerId = ledger?.id ?? 0;

  const passwordHash = await hashPassword(PASSWORD);
  for (const [email, role] of [
    ["admin@exemple.cat", "admin"],
    ["mira@exemple.cat", "viewer"],
  ] as const) {
    const [user] = await db
      .insert(users)
      .values({ email, fullName: "", passwordHash, isActive: true, isAdmin: true })
      .returning();
    await db.insert(userLedgerPermissions).values({ userId: user?.id ?? 0, ledgerId, role });
  }
  admin = await signIn("admin@exemple.cat");
  viewer = await signIn("mira@exemple.cat");
});

beforeEach(async () => {
  await db.update(ledgers).set(STORED).where(eq(ledgers.id, ledgerId));
});

function save(field: Record<string, string>, session = admin) {
  return requestAs(session, URL, { method: "POST", body: new URLSearchParams(field) });
}

async function stored() {
  const [row] = await db.select().from(ledgers).where(eq(ledgers.id, ledgerId));
  return row;
}

describe("saving one setting", () => {
  test("changes its column and leaves the others", async () => {
    const cases = [
      [{ name: "Casa" }, { name: "Casa" }],
      [{ description: "" }, { description: "" }],
      [{ color: "#0E9384" }, { color: "#0E9384", colorUi: espaiUi("#0E9384") }],
      [{ overdraft_threshold: "-120,5" }, { overdraftThreshold: "-120.50" }],
      [{ savings_enabled: "1" }, { savingsEnabled: true }],
    ] as const;

    for (const [sent, changed] of cases) {
      await db.update(ledgers).set(STORED).where(eq(ledgers.id, ledgerId));
      expect((await save(sent)).status).toBe(200);
      expect(await stored()).toMatchObject({ ...STORED, ...changed });
    }
  });

  test("confirms it, and a rename or a colour reaches the shell", async () => {
    const name = await (await save({ name: "Casa" })).text();
    expect(name).toContain("toast-success");
    expect(name).toMatch(/id="selector-espai" hx-swap-oob="true"[\s\S]*Casa/);
    expect(name).toMatch(/id="espai-dalt" hx-swap-oob="true"[\s\S]*Casa/);
    expect(name).toMatch(/id="titol-configuracio" hx-swap-oob="true"[\s\S]*Casa/);

    const color = await (await save({ color: "#0E9384" })).text();
    expect(color).toMatch(/id="color-espai" hx-swap-oob="true"[\s\S]*--espai-ui:#008475/);

    const description = await (await save({ description: "Casa" })).text();
    expect(description).toContain("toast-success");
    expect(description).not.toContain("selector-espai");
  });

  test("a refused value comes back as it was typed, and nothing is stored", async () => {
    const res = await save({ overdraft_threshold: "molt" });
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('value="molt"');
    expect(html).toContain("Ha de ser un import");
    expect(await stored()).toMatchObject(STORED);
  });

  test("a request with no setting in it, or from whoever cannot configure, changes nothing", async () => {
    expect((await save({ code: "altre" })).status).toBe(422);
    expect((await save({ name: "Casa" }, viewer)).status).toBe(403);
    expect(await stored()).toMatchObject(STORED);
  });
});

describe("the kind of espai", () => {
  const nav = 'href="/e/personal/estalvi"';

  test("switches Estalvi with it, and the switch and the menu come back changed", async () => {
    await db.update(ledgers).set({ savingsEnabled: true }).where(eq(ledgers.id, ledgerId));
    const off = await (await save({ kind: "expenses" })).text();
    expect(await stored()).toMatchObject({ kind: "expenses", savingsEnabled: false });
    expect(off).toMatch(/id="camp-savings_enabled" hx-swap-oob="true"/);
    expect(off).toMatch(/id="nav-espai" hx-swap-oob="true"/);
    expect(off).not.toContain(nav);
    expect(off).toContain('href="/e/personal/rebuts"');

    const on = await (await save({ kind: "personal" })).text();
    expect(await stored()).toMatchObject({ ...STORED, savingsEnabled: true });
    expect(on).toContain(nav);
    expect(on).not.toContain('href="/e/personal/rebuts"');
  });

  test("choosing the one it already had leaves Estalvi as somebody set it", async () => {
    const same = await (await save({ kind: "personal" })).text();
    expect(await stored()).toMatchObject(STORED);
    expect(same).not.toContain("camp-savings_enabled");
  });

  test("an unknown one, or one from whoever cannot configure, changes nothing", async () => {
    expect((await save({ kind: "altres" })).status).toBe(422);
    expect((await save({ kind: "expenses" }, viewer)).status).toBe(403);
    expect(await stored()).toMatchObject(STORED);
  });

  test("Subministraments is in the menu of one for expenses", async () => {
    const link = 'href="/e/personal/subministraments"';
    const menu = async () => (await requestAs(admin, "/e/personal")).text();
    expect(await menu()).not.toContain(link);
    await save({ kind: "expenses" });
    expect(await menu()).toContain(link);
  });
});

describe("who gets the alerts", () => {
  const add = (correu: string, session = admin) =>
    requestAs(session, `${URL}/destinataris`, {
      method: "POST",
      body: new URLSearchParams({ correu }),
    });
  const remove = (adreca: string, session = admin) =>
    requestAs(session, `${URL}/destinataris/treu`, {
      method: "POST",
      body: new URLSearchParams({ adreca }),
    });

  test("an address is added once, and removed on its own", async () => {
    expect((await add(" parella@exemple.cat ")).status).toBe(200);
    await add("PARELLA@exemple.cat");
    expect((await stored())?.alertRecipients).toEqual([
      "avisos@exemple.cat",
      "parella@exemple.cat",
    ]);

    await remove("avisos@exemple.cat");
    expect((await stored())?.alertRecipients).toEqual(["parella@exemple.cat"]);
  });

  test("what is not an address stays in the field, with the error", async () => {
    const res = await add("no-es-un-correu");
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('value="no-es-un-correu"');
    expect(html).toContain("no és una adreça");
    expect(await stored()).toMatchObject(STORED);
  });

  test("with nobody, it says who gets them instead", async () => {
    const html = await (await remove("avisos@exemple.cat")).text();
    expect(html).toContain("els avisos van als destinataris generals");
    expect((await stored())?.alertRecipients).toEqual([]);
  });

  test("offers this espai's members, and only them, until they are added", async () => {
    const [other] = await db
      .insert(ledgers)
      .values({ ...STORED, code: "altre", currency: "EUR", position: 1, isActive: true })
      .returning();
    const people = await db
      .insert(users)
      .values(
        [
          { email: "parella@exemple.cat", fullName: "Parella", isActive: true },
          { email: "antiga@exemple.cat", fullName: "Antiga", isActive: false },
          { email: "fora@exemple.cat", fullName: "Fora", isActive: true },
        ].map((user) => ({ ...user, passwordHash: "x", isAdmin: false })),
      )
      .returning();
    await db.insert(userLedgerPermissions).values(
      people.map((user) => ({
        userId: user.id,
        ledgerId: user.fullName === "Fora" ? (other?.id ?? 0) : ledgerId,
        role: "viewer" as const,
      })),
    );

    try {
      const page = await (await requestAs(admin, `${URL}?seccio=avisos`)).text();
      expect(page).toContain('aria-label="Afegeix Parella"');
      expect(page).toContain('aria-label="Afegeix admin@exemple.cat"');
      expect(page).not.toContain("Antiga");
      expect(page).not.toContain("Fora");
      expect(page).not.toContain("fora@exemple.cat");
      expect(await stored()).toMatchObject(STORED);

      const added = await (await add("PARELLA@exemple.cat")).text();
      expect(added).not.toContain('aria-label="Afegeix Parella"');
      expect(added).toMatch(/title="PARELLA@exemple.cat"\s*>Parella</);

      const removed = await (await remove("PARELLA@exemple.cat")).text();
      expect(removed).toContain('aria-label="Afegeix Parella"');
    } finally {
      for (const { id } of people) await db.delete(users).where(eq(users.id, id));
      await db.delete(ledgers).where(eq(ledgers.id, other?.id ?? 0));
    }
  });

  test("a viewer changes nothing", async () => {
    expect((await add("altre@exemple.cat", viewer)).status).toBe(403);
    expect((await remove("avisos@exemple.cat", viewer)).status).toBe(403);
    expect(await stored()).toMatchObject(STORED);
  });
});

describe("the page", () => {
  test("has no save button, and meets the contract", async () => {
    for (const seccio of ["general", "avisos"]) {
      const html = await (await requestAs(admin, `${URL}?seccio=${seccio}`)).text();
      expect(html).toContain("Configuració de");
      expect(html).toContain("Els canvis es desen sols");
      expect(html).not.toMatch(/>\s*Desa\s*</);
      const violations = await checkDocument(html);
      expect(violations, formatViolations(violations)).toEqual([]);
    }
  });

  test("whoever cannot configure does not open it", async () => {
    const res = await requestAs(viewer, URL);
    expect(res.status).toBe(403);
    const html = await res.text();
    expect(html).toContain("Pot configurar");
    expect(html).not.toContain('name="color"');
    expect(html).not.toContain("Els canvis es desen sols");
  });
});

describe("the sections that are read only", () => {
  const section = async (seccio: string) =>
    (await requestAs(admin, `${URL}?seccio=${seccio}`)).text();

  test("an account shows its bank, a masked IBAN and its balance", async () => {
    await db.delete(bankConnections);
    const [connection] = await db
      .insert(bankConnections)
      .values({
        name: "Prova",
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
        ebAccountUid: "uid-configuracio",
        name: "Compte de prova",
        product: "",
        iban: "ES0000000000000000001330",
        currency: "EUR",
        cashAccountType: "CACC",
        usage: "PRIV",
        isActive: true,
        raw: {},
      })
      .returning();
    expect(await section("comptes")).toContain("Sense saldo");
    await db.insert(balances).values({
      accountId: account?.id ?? 0,
      referenceDate: "2026-01-01",
      balanceType: "CLBD",
      amount: "2840.15",
      fetchedAt: new Date(),
      currency: "EUR",
    });

    const html = await section("comptes");
    expect(html).toContain("Santander · ES00····1330");
    expect(html).toContain("2.840,15");
    expect(html).not.toContain("ES0000000000000000001330");
    expect(html).toContain('href="/administracio/bancs"');
  });

  test("a member shows the role, and access is changed somewhere else", async () => {
    const html = await section("membres");
    expect(html).toContain("admin@exemple.cat (tu)");
    expect(html).toContain("Pot veure");
    expect(html).toContain('href="/administracio"');
    expect(html).not.toContain('<select name="role"');
  });

  test("every section follows the theme and meets the contract", async () => {
    for (const seccio of ["comptes", "membres", "categories", "etiquetes"]) {
      const html = await section(seccio);
      expect(html).not.toContain("is-light");
      const violations = await checkDocument(html);
      expect(violations, formatViolations(violations)).toEqual([]);
    }
  });
});

describe("the colour preview", () => {
  const preview = (color: string) =>
    requestAs(admin, `${URL}/fragment/previa-color?color=${encodeURIComponent(color)}`);

  test("draws both themes with the guarded colour, and saves nothing", async () => {
    const html = await (await preview("#EAB308")).text();
    expect(html).toContain('data-theme="light"');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain("--espai-ui:#9E6A00");
    expect(html).toContain("massa clar per a text blanc");
    expect(await stored()).toMatchObject(STORED);
  });

  test("warns about a colour that reads as a state", async () => {
    expect(await (await preview("#FF0000")).text()).toContain("assembla al vermell");
    expect(await (await preview("#2563EB")).text()).not.toContain("assembla al");
  });

  test("refuses what is not a colour", async () => {
    expect((await preview("red;}")).status).toBe(422);
  });
});
