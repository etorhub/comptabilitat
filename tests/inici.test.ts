/**
 * Inici: the espais a person can open, and nothing from the ones they cannot.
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
import { fillForTests } from "../src/services/demo.ts";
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

async function read(who: keyof typeof cookies, url: string): Promise<string> {
  const res = await app.request(url, { headers: { Cookie: cookies[who] } });
  expect(res.status).toBe(200);
  // The page without the shell, which has its own espai picker.
  const html = await res.text();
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
    const html = await read("demo", "/e/personal");
    expect(cards(html)).toBe(3);

    const overviews = await espaiOverviews(
      await Promise.all(["personal", "calella", "pardals"].map(ledger)),
      { withAlerts: true },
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
    const html = await read("parella", "/e/pardals");
    expect(cards(html)).toBe(1);
    expect(html).not.toContain("Calella");
    expect(html).not.toContain("/e/calella");
    expect(html).not.toContain("/e/personal");
    // Avisos is a 404 for them, so nothing sends them there.
    expect(html).not.toContain("/avisos");
  });

  test("a viewer is not asked to review", async () => {
    const html = await read("sogra", "/e/calella");
    expect(html).toContain("per revisar");
    expect(html).not.toContain("vista=revisar");
  });

  test("an espai with nothing to confirm says so", async () => {
    const { id } = await ledger("pardals");
    const pending = and(eq(transactions.ledgerId, id), eq(transactions.needsReview, true));
    const ids = await db.select({ id: transactions.id }).from(transactions).where(pending);
    await db.update(transactions).set({ needsReview: false }).where(pending);
    expect(await read("parella", "/e/pardals")).toContain("Tot revisat");
    for (const row of ids) {
      // eslint-disable-next-line no-await-in-loop
      await db
        .update(transactions)
        .set({ needsReview: true })
        .where(eq(transactions.id, row.id));
    }
  });
});
