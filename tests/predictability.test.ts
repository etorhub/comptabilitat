/**
 * Previsibilitat with the database: which part each movement goes to, that the
 * total is the one of Informes, and the page.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { and, eq, ilike, inArray, sql } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import { ledgers, recurringSeries, transactions } from "../src/db/schema/index.ts";
import { addDays, addMonths, todayLocal } from "../src/lib/time.ts";
import { fillForTests } from "../src/services/demo.ts";
import { workspacePredictability } from "../src/services/predictability.ts";
import { addCover } from "../src/services/covers.ts";
import { money } from "../src/lib/money.ts";
import { setSeriesInForecast } from "../src/services/recurring.ts";
import { monthlySeries } from "../src/services/reports.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

const today = todayLocal();
const current = today.slice(0, 7);
const url = "/e/pardals/previsio/previsibilitat";
let session: Session;

async function idOf(code: string): Promise<number> {
  const [row] = await db.select({ id: ledgers.id }).from(ledgers).where(eq(ledgers.code, code));
  return row?.id ?? 0;
}

const ofMonth = async (code: string, month: string) => {
  const { months } = await workspacePredictability(await idOf(code), today);
  const found = months.find((row) => row.month === month);
  if (!found) throw new Error(`${month} is not scored`);
  return found;
};

beforeAll(async () => {
  await db.execute(sql`truncate ledgers, users, bank_connections, merchants cascade`);
  await fillForTests("demo@exemple.cat", PASSWORD);
  session = await signIn("demo@exemple.cat");
}, 180_000);

describe("the figures", () => {
  test.each(["personal", "pardals", "calella"])(
    "%s: what was foreseen and what was not add up to the spending of Informes",
    async (code) => {
      const id = await idOf(code);
      const { months } = await workspacePredictability(id, today);
      const informes = await monthlySeries(
        [id],
        `${addMonths(current, -12)}-01`,
        addDays(`${current}-01`, -1),
      );
      expect(months).toHaveLength(12);
      for (const month of months) {
        const { expenses } = informes.find(({ periode }) => periode === month.month) ?? {
          expenses: "0.00",
        };
        expect(month.spent).toBe(expenses);
        expect(money(month.foreseen).plus(money(month.unforeseen)).toFixed(2)).toBe(expenses);
      }
    },
  );

  test("the covered part is no spending, here or in Informes", async () => {
    const id = await idOf("calella");
    const month = addMonths(current, -2);
    const before = await ofMonth("calella", month);
    const [like] = await db.select().from(transactions).where(eq(transactions.ledgerId, id));
    if (!like) throw new Error("the demo has no movements in Calella");
    const { id: _, ...row } = { ...like, transferGroupId: null, categoryId: null };
    const added = await db
      .insert(transactions)
      .values(
        [
          { ...row, dedupKey: "caldera", bookingDate: `${month}-10`, amount: "-600.00" },
          { ...row, dedupKey: "tot", bookingDate: `${month}-11`, amount: "-50.00" },
          { ...row, dedupKey: "ajuda", bookingDate: `${month}-12`, amount: "450.00" },
        ].map((movement) => ({ ...movement, reportingDate: null })),
      )
      .returning({ id: transactions.id });
    const [boiler, small, help] = added.map((movement) => movement.id);
    await addCover(id, small ?? 0, help ?? 0, null);
    await addCover(id, boiler ?? 0, help ?? 0, null);

    const after = await ofMonth("calella", month);
    const [informes] = await monthlySeries(
      [id],
      `${month}-01`,
      addDays(`${addMonths(month, 1)}-01`, -1),
    );
    await db.delete(transactions).where(
      inArray(
        transactions.id,
        added.map((m) => m.id),
      ),
    );

    expect(money(after.spent).minus(money(before.spent)).toFixed(2)).toBe("200.00");
    expect(informes?.expenses).toBe(after.spent);
    expect(after.causes.some((cause) => cause.id === small)).toBe(false);
  });

  test("a purchase of another size is what weighs the most in its month", async () => {
    const [jewel] = await db
      .select({ id: transactions.id, day: transactions.bookingDate })
      .from(transactions)
      .where(eq(transactions.amount, "-890.00"));
    const score = await ofMonth("pardals", jewel?.day.slice(0, 7) ?? "");
    expect(score.causes[0]).toMatchObject({ id: jewel?.id, why: "purchase" });
  });

  test("a recurrent stops being foreseen while it is paused", async () => {
    const [series] = await db
      .select()
      .from(recurringSeries)
      .where(
        and(ilike(recurringSeries.label, "%netflix%"), eq(recurringSeries.status, "active")),
      );
    if (!series) throw new Error("the demo has no Netflix");
    const month = addMonths(current, -1);
    const before = await ofMonth("personal", month);
    await setSeriesInForecast(series.id, false);
    const paused = await ofMonth("personal", month);
    await setSeriesInForecast(series.id, true);

    expect(paused.spent).toBe(before.spent);
    expect(paused.causes.some(({ why }) => why === "paused")).toBe(true);
    expect(money(paused.bills).lt(money(before.bills))).toBe(true);
  });
});

describe("the page", () => {
  test("opens on the last closed month, and a link opens another", async () => {
    const text = await (await requestAs(session, url)).text();
    expect(text).toContain("De cada 100 € que gastes");
    expect(text).toContain("pas a pas");

    const month = addMonths(current, -3);
    const res = await requestAs(session, `${url}/fragment/mes?mes=${month}`);
    expect(res.headers.get("HX-Push-Url")).toBe(`${url}?mes=${month}`);
    expect(await res.text()).not.toContain("<html");
  });

  test.each(["mes=ahir", "mes=1999-01"])("%s shows the last month", async (query) => {
    const res = await requestAs(session, `${url}/fragment/mes?${query}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Push-Url")).toBe(url);
  });

  test("Saldo previst says the margin", async () => {
    const text = await (await requestAs(session, "/e/pardals/previsio")).text();
    expect(text).toContain("l&#39;imprevist no ha passat de");
  });

  test("without access it is the same 404 as an espai that does not exist", async () => {
    const outsider = await signIn("sogra@exemple.cat");
    const closed = await requestAs(outsider, url);
    const missing = await requestAs(outsider, url.replace("pardals", "no-hi-es"));
    expect(closed.status).toBe(404);
    expect(await closed.text()).toBe(await missing.text());
  });
});
