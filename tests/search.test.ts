/**
 * Cerca, against the database: it finds what Moviments lists, and nothing of
 * an espai the person cannot open or of a movement that is masked.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  categories,
  ledgers,
  merchants,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { fillForTests } from "../src/services/demo.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

let admin: Session;
let guest: Session;
const id = { personal: 0, pardals: 0 };
let guestId = 0;

beforeAll(async () => {
  await db.delete(alerts);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);
  await fillForTests("demo@exemple.cat", PASSWORD);

  const espais = await db.select().from(ledgers);
  id.personal = espais.find(({ code }) => code === "personal")?.id ?? 0;
  id.pardals = espais.find(({ code }) => code === "pardals")?.id ?? 0;

  const [person] = await db
    .insert(users)
    .values({
      email: "convidat@exemple.cat",
      fullName: "Convidat",
      passwordHash: await hashPassword(PASSWORD),
      isAdmin: false,
      isActive: true,
    })
    .returning();
  guestId = person?.id ?? 0;
  await db
    .insert(userLedgerPermissions)
    .values({ userId: person?.id ?? 0, ledgerId: id.pardals, role: "viewer" });

  admin = await signIn("demo@exemple.cat");
  guest = await signIn("convidat@exemple.cat");
}, 180_000);

async function search(
  q: string,
  extra: Record<string, string> = {},
  who = admin,
  code = "personal",
) {
  const res = await requestAs(who, `/e/${code}/cerca?${new URLSearchParams({ q, ...extra })}`);
  expect(res.status).toBe(200);
  return res.text();
}

/** The address behind "Mostra els N moviments a Moviments". */
function wholeSet(html: string): string {
  const tag = /<a class="cerca-tots"[^>]*>/.exec(html)?.[0] ?? "";
  return (/href="([^"]*)"/.exec(tag)?.[1] ?? "").replaceAll("&amp;", "&");
}

const counted = (html: string) =>
  Number(/Moviments · (\d+)/.exec(html.replace(/\s+/g, " "))?.[1]);

describe("the same set as Moviments", () => {
  for (const q of [
    "mercadona",
    "combustible",
    "transport",
    "> 40",
    "despeses < 20",
    "ingressos",
    "recurrents",
    "el mes passat",
    "sense categoria",
    "transferències",
    "·1234",
  ]) {
    test(q, async () => {
      const html = await search(q);
      const href = wholeSet(html);
      // A query with no result has no link, and there is nothing to compare.
      if (href === "") {
        expect(html).toContain("Cap resultat");
        return;
      }
      const list = await (await requestAs(admin, href)).text();
      const summary = /moviments-resum[\s\S]*?<\/div>/.exec(list)?.[0] ?? "";
      const shown = /<span class="num">(\d+)<\/span>/.exec(summary)?.[1];
      expect(Number(shown)).toBe(counted(html));

      const total = /class="t-kpi-sm">\s*<span[^>]*>([^<]+)</.exec(html)?.[1] ?? "no";
      expect(summary).toContain(total);
    });
  }
});

test("a parent category includes its children", async () => {
  const [child] = await db
    .select({ id: categories.id, parentId: categories.parentId })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(eq(transactions.ledgerId, id.personal), eq(categories.slug, "transport-combustible")),
    )
    .limit(1);
  const list = async (categoryId: number) =>
    (
      await requestAs(admin, `/e/personal/moviments?categoria=${categoryId}&periode=tot`)
    ).text();
  if (!child?.parentId) throw new Error("la demo no té combustible");
  const [row] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.ledgerId, id.personal), eq(transactions.categoryId, child.id)))
    .limit(1);
  expect(await list(child.id)).toContain(`moviment-${row?.id}"`);
  expect(await list(child.parentId)).toContain("Repsol");
});

test("accents and capitals do not matter, and a given name is found", async () => {
  const [row] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.ledgerId, id.personal))
    // The first is the payroll. Any other could have only transfers, which the list hides.
    .orderBy(merchants.id)
    .limit(1);
  await db
    .update(merchants)
    .set({ displayName: "Forn de la Plaça" })
    .where(eq(merchants.id, row?.id ?? 0));
  const html = await search("PLACA");
  expect(html).toContain("Comerços");
  expect(counted(html)).toBeGreaterThan(0);
  await db
    .update(merchants)
    .set({ displayName: row?.displayName ?? "" })
    .where(eq(merchants.id, row?.id ?? 0));
});

describe("privacy", () => {
  test("an espai the person cannot open is a 404", async () => {
    const res = await requestAs(guest, "/e/personal/cerca?q=repsol");
    const missing = await requestAs(guest, "/e/inventat/cerca?q=repsol");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(await missing.text());
  });

  test("«Tots els espais» means the ones they have", async () => {
    expect(counted(await search("repsol"))).toBeGreaterThan(0);
    const html = await search("repsol", { abast: "tots" }, guest, "pardals");
    const rows = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.ledgerId, id.personal));
    for (const row of rows) expect(html).not.toContain(`moviment=${row.id}"`);
    expect(html).not.toContain("/e/personal");
    expect(await search("a personal", {}, guest, "pardals")).not.toContain("/e/personal");
  });

  test("a masked movement is not found by what it hides", async () => {
    const hidden = await db
      .select({ id: transactions.id })
      .from(transactions)
      .innerJoin(merchants, eq(merchants.id, transactions.merchantId))
      .where(and(eq(transactions.ledgerId, id.personal), eq(merchants.displayName, "Repsol")));
    const ids = hidden.map((row) => row.id);
    expect(ids.length).toBeGreaterThan(0);
    await db
      .update(transactions)
      .set({ displayDescription: "Regal" })
      .where(inArray(transactions.id, ids));

    const html = await search("repsol");
    expect(html).toContain("Cap resultat");
    const alias = await search("regal");
    expect(counted(alias)).toBe(ids.length);
    expect(alias).not.toContain("Repsol");

    await db
      .update(transactions)
      .set({ displayDescription: null })
      .where(inArray(transactions.id, ids));
  });

  test("administration and settings not for a viewer", async () => {
    expect(await search("convida")).toContain("/administracio");
    expect(await search("llindar")).toContain("seccio=avisos");
    expect(await search("convida", {}, guest, "pardals")).not.toContain("/administracio");
    expect(await search("llindar", {}, guest, "pardals")).not.toContain("configuracio");
  });
});

describe("what the role opens", () => {
  const settings = "/e/pardals/configuracio?seccio=avisos";

  test("Avisos for every member, settings only for whoever can configure", async () => {
    const set = (role: "viewer" | "admin") =>
      db
        .update(userLedgerPermissions)
        .set({ role })
        .where(eq(userLedgerPermissions.userId, guestId));

    expect(await search("avisos", {}, guest, "pardals")).toContain("/e/pardals/avisos");
    expect(await search("llindar", {}, guest, "pardals")).not.toContain(settings);
    await set("admin");
    const html = await search("llindar", {}, guest, "pardals");
    expect(html).toContain(settings);
    expect(await search("convida", {}, guest, "pardals")).not.toContain("/administracio");
    await set("viewer");
  });
});

describe("the box", () => {
  test("is a dialog with a combobox on every espai page, with the device's keys", async () => {
    const open = async (agent: string) =>
      (
        await requestAs(admin, "/e/personal/previsio", { headers: { "User-Agent": agent } })
      ).text();
    const mac = await open("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)");
    expect(mac).toContain('data-tecla="meta"');
    expect(mac).toContain("⌘K");
    const other = await open("Mozilla/5.0 (X11; Linux x86_64)");
    expect(other).toContain('data-tecla="ctrl"');
    expect(other).toContain("Ctrl K");
    expect(other).not.toContain("⌘");
    expect(other).toContain('role="combobox"');
  });

  test("what is typed is escaped", async () => {
    expect(await search("<script>x</script>")).not.toContain("<script>");
  });

  test("a movement opens its detail in Moviments", async () => {
    const html = await search("repsol");
    const movement = /moviment=(\d+)/.exec(html)?.[1];
    const list = await (
      await requestAs(admin, `/e/personal/moviments?periode=tot&moviment=${movement}`)
    ).text();
    expect(list).toContain(`/moviments/${movement}/fragment/detall"\n`.trim());
    expect(
      await (await requestAs(admin, "/e/personal/moviments?moviment=res")).text(),
    ).toContain("detall");
  });
});
