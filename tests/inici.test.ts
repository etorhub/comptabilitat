/**
 * Inici: the espais a person can open, and nothing from the ones they cannot.
 * And Resum, where each espai opens.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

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
import { balance, shortDate } from "../src/lib/format.ts";
import { todayLocal } from "../src/lib/time.ts";
import { fillForTests } from "../src/services/demo.ts";
import { monthBounds, monthToDate } from "../src/services/reports.ts";
import { espaiOverviews } from "../src/services/overview.ts";
import { app } from "../src/server.ts";
import { signIn } from "./helpers.ts";

const cookies = { demo: "", parella: "", sogra: "" };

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

  const { password } = await fillForTests();
  for (const who of ["demo", "parella", "sogra"] as const) {
    // eslint-disable-next-line no-await-in-loop
    cookies[who] = (await signIn(`${who}@exemple.cat`, password)).cookie;
  }
}, 120_000);

async function whole(who: keyof typeof cookies, url: string): Promise<string> {
  const res = await app.request(url, { headers: { Cookie: cookies[who] } });
  expect(res.status).toBe(200);
  return res.text();
}

/** The page without the shell, which has its own espai picker. */
async function read(who: keyof typeof cookies, url: string): Promise<string> {
  const html = await whole(who, url);
  return html.slice(html.indexOf("<main"), html.indexOf("</main>"));
}

const cards = (html: string) => html.match(/class="inici-espai[ "]/g)?.length ?? 0;

async function ledger(code: string) {
  const [row] = await db.select().from(ledgers).where(eq(ledgers.code, code));
  if (!row) throw new Error(`falta ${code}`);
  return row;
}

describe("the espai cards", () => {
  test("the owner of three sees three, with balance, review count and risk", async () => {
    const html = await read("demo", "/");
    expect(cards(html)).toBe(3);

    const overviews = await espaiOverviews(
      await Promise.all(["personal", "calella", "pardals"].map(ledger)),
    );
    for (const espai of overviews) {
      expect(html).toContain(balance(espai.balance));
      expect(html).toContain(`href="/e/${espai.code}/moviments?vista=revisar"`);
    }
    const calella = overviews.find((espai) => espai.code === "calella");
    expect(calella?.riskDay).not.toBeNull();
    expect(html).toContain(`Risc ${shortDate(calella?.riskDay ?? "")}`);
    // The pending alert opens the espai it is about, not the current one.
    expect(html).toContain('href="/e/calella/avisos"');
  });

  test("somebody with one espai gets nothing from the others", async () => {
    const html = await read("parella", "/");
    expect(cards(html)).toBe(1);
    expect(html).not.toContain("Calella");
    expect(html).not.toContain("/e/calella");
    expect(html).not.toContain("/e/personal");
    expect(html).not.toContain("/configuracio");
    for (const url of ["/", "/e/pardals"]) {
      // eslint-disable-next-line no-await-in-loop
      const page = await whole("parella", url);
      expect(page).not.toContain("Calella");
      expect(page).not.toContain("/configuracio");
    }
    // Every member reads Avisos, and only their own.
    expect(await whole("parella", "/e/pardals")).toContain('href="/e/pardals/avisos"');
  });

  test("a viewer is not asked to review", async () => {
    const html = await read("sogra", "/");
    expect(html).toContain("per revisar");
    expect(html).not.toContain("vista=revisar");
  });

  test("an espai with nothing to confirm says so", async () => {
    const { id } = await ledger("pardals");
    const pending = and(eq(transactions.ledgerId, id), eq(transactions.needsReview, true));
    const ids = await db.select({ id: transactions.id }).from(transactions).where(pending);
    await db.update(transactions).set({ needsReview: false }).where(pending);
    expect(await read("parella", "/")).toContain("Tot revisat");
    for (const row of ids) {
      // eslint-disable-next-line no-await-in-loop
      await db
        .update(transactions)
        .set({ needsReview: true })
        .where(eq(transactions.id, row.id));
    }
  });
});

/** What the screen says, without the markup. */
const words = (html: string) =>
  html
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll("&#39;", "'")
    .replaceAll(/\s+/g, " ");

describe("Resum", () => {
  test("says nothing about the other espais", async () => {
    const html = await read("demo", "/e/personal");
    expect(cards(html)).toBe(0);
    expect(html).not.toContain("/e/calella");
    expect(html).not.toContain("/e/pardals");
  });
});

describe("the figures", () => {
  test.each([30, 90])("the forecast at %i dies is the one of Previsió", async (days) => {
    const home = await read("demo", `/e/personal?horitzo=${days}`);
    const forecast = await read("demo", `/e/personal/previsio?horitzo=${days}`);

    const answer = /inici-previsio">\s*<p>([^<]+)<\/p>/.exec(home)?.[1];
    expect(answer).toBeDefined();
    expect(forecast).toContain(`<p>${answer ?? ""}</p>`);

    const after = (html: string, label: string) =>
      new RegExp(`${label}[^≈]*(≈ [\\d.−]+\\s€)`).exec(words(html))?.[1];
    for (const label of ["Punt més baix", `D'aquí a ${days} dies`]) {
      expect(after(home, label)).toBeDefined();
      expect(after(home, label)).toBe(after(forecast, label));
    }
  });

  test("the horizon swaps the card alone", async () => {
    const res = await app.request("/e/personal/fragment/saldo-previst?horitzo=30", {
      headers: { Cookie: cookies.demo, "HX-Request": "true" },
    });
    const html = await res.text();
    expect(html).toContain('id="saldo-previst"');
    expect(html).not.toContain("<main");
    expect(res.headers.get("HX-Push-Url")).toBe("/e/personal?horitzo=30");
  });

  test("the month matches Informes over the same days", async () => {
    const today = todayLocal();
    const [first] = monthBounds(today);
    const { id } = await ledger("personal");
    const month = await monthToDate(id, today);

    const home = await read("demo", "/e/personal");
    const link = `/e/personal/informes?criteri=dates&des=${first}&fins=${today}`;
    expect(home).toContain(link.replaceAll("&", "&amp;"));
    expect(home).toContain(balance(month.expenses));
    expect(await read("demo", link)).toContain(balance(month.expenses));
    // Informes opens on the twelve complete months the average comes from.
    expect(Number(month.monthlyAverage)).toBeGreaterThan(0);
  });
});

describe("the phone bar", () => {
  test("says the espai and the section on every page", async () => {
    const sections = {
      "": "Resum Personal",
      "/moviments?vista=revisar": "Moviments Personal",
      "/previsio/recurrents": "Previsió Personal",
      "/configuracio": "Configuració Personal",
      "/etiquetes/vacances": "Etiquetes Personal",
    };
    for (const [path, where] of Object.entries(sections)) {
      const html = await whole("demo", `/e/personal${path}`);
      const bar = /<header class="dalt">.*?<\/header>/s.exec(html)?.[0] ?? "";
      expect(words(bar)).toContain(where);
      expect(bar).toContain('popovertarget="menu"');
    }
    const home = await whole("demo", "/");
    expect(words(/<header class="dalt">.*?<\/header>/s.exec(home)?.[0] ?? "")).toContain(
      "Inici Tots els espais",
    );
    const admin = await whole("demo", "/administracio/bancs");
    const bar = /<header class="dalt">.*?<\/header>/s.exec(admin)?.[0] ?? "";
    expect(words(bar)).toContain("Bancs Administració");
  });
});
