/**
 * Subministraments against the database: which movements are bills, what is
 * followed, what gets saved, and who can touch it.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
  utilities,
  utilityBills,
  type LedgerRole,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { todayLocal } from "../src/lib/time.ts";
import { expectedFlow } from "../src/services/forecast.ts";
import { notifyPending } from "../src/services/notify.ts";
import { confirmSeries, detectRecurring } from "../src/services/recurring.ts";
import { checkUtilities } from "../src/services/utility-alerts.ts";
import { deleteCategory } from "../src/services/categories.ts";
import { seedCategories } from "../src/services/seed.ts";
import {
  follow,
  followedUtilities,
  followedUtility,
  saveReading,
  setOneOff,
  unfollow,
} from "../src/services/utilities.ts";
import { shiftMonths } from "../src/services/utility-rules.ts";
import { PASSWORD, requestAs, signIn } from "./helpers.ts";

const TODAY = todayLocal();
const ELECTRICITY = "subministraments-electricitat";

let personal = 0;
let calella = 0;
let slugs = new Map<string, number>();
const accountOf = new Map<number, number>();
let key = 0;

const slug = (name: string) => slugs.get(name) ?? 0;

async function bill(
  monthsAgo: number,
  amount: string,
  options: {
    category?: number;
    merchantId?: number;
    status?: "booked" | "pending";
    isExcluded?: boolean;
  } = {},
): Promise<number> {
  key += 1;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: accountOf.get(personal) ?? 0,
      ledgerId: personal,
      dedupKey: `u-${key}`,
      source: "enablebanking",
      bookingDate: shiftMonths(TODAY, -monthsAgo),
      amount,
      currency: "EUR",
      status: options.status ?? "booked",
      description: "Rebut",
      normalizedDescription: "REBUT",
      counterparty: "",
      bankTransactionCode: "",
      merchantId: options.merchantId ?? null,
      categoryId: options.category ?? slug(ELECTRICITY),
      categorySource: "user",
      needsReview: false,
      notes: "",
      tags: [],
      isExcluded: options.isExcluded ?? false,
      raw: {},
    })
    .returning({ id: transactions.id });
  return row?.id ?? 0;
}

const bills = async (amounts: string[], category?: number) => {
  const ids: number[] = [];
  for (const [index, amount] of amounts.entries()) {
    ids.push(await bill(amounts.length - 1 - index, amount, { category }));
  }
  return ids;
};

const electricity = () => followedUtility(personal, slug(ELECTRICITY), TODAY);
const names = async () => (await followedUtilities(personal, TODAY)).map((row) => row.slug);

async function person(email: string, access: Record<number, LedgerRole>, isAdmin = false) {
  const [user] = await db
    .insert(users)
    .values({
      email,
      fullName: email,
      passwordHash: await hashPassword(PASSWORD),
      isAdmin,
      isActive: true,
    })
    .returning();
  for (const [ledgerId, role] of Object.entries(access)) {
    await db
      .insert(userLedgerPermissions)
      .values({ userId: user?.id ?? 0, ledgerId: Number(ledgerId), role });
  }
  return signIn(email);
}

beforeEach(async () => {
  await db.delete(alerts);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  const rows = await db
    .insert(ledgers)
    .values(
      ["personal", "calella"].map((code, position) => ({
        code,
        name: code,
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position,
        isActive: true,
        alertRecipients: [],
      })),
    )
    .returning();
  personal = rows.find((row) => row.code === "personal")?.id ?? 0;
  calella = rows.find((row) => row.code === "calella")?.id ?? 0;
  await seedCategories(personal);
  slugs = new Map(
    (await db.select().from(categories).where(eq(categories.ledgerId, personal))).map((row) => [
      row.slug,
      row.id,
    ]),
  );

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
  const [account] = await db
    .insert(accounts)
    .values({
      connectionId: connection?.id ?? 0,
      ledgerId: personal,
      ebAccountUid: "a",
      name: "a",
      product: "",
      iban: "ES00",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  accountOf.set(personal, account?.id ?? 0);
});

describe("what is followed", () => {
  test("electricity, gas and water on their own, from the third bill", async () => {
    await bills(["-50", "-51"]);
    expect(await names()).toEqual([]);
    await bill(3, "-52");
    expect(await names()).toEqual([ELECTRICITY]);
    await bills(["-30", "-30", "-30"], slug("subministraments-internet-i-telefon"));
    expect(await names()).toEqual([ELECTRICITY]);
  });

  test("any other spending category when somebody asks, and none when they do not", async () => {
    await bills(["-50", "-51", "-52"]);
    const waste = slug("subministraments-residus");
    await follow(personal, waste, null);
    expect((await names()).toSorted()).toEqual([ELECTRICITY, "subministraments-residus"]);

    await unfollow(personal, slug(ELECTRICITY));
    expect(await names()).toEqual(["subministraments-residus"]);
    await follow(personal, slug(ELECTRICITY), "kWh");
    expect(await names()).toContain(ELECTRICITY);
    expect(follow(personal, slug("ingressos-del-treball-nomina"), null)).rejects.toThrow();
  });

  test("changing company goes on with the same history", async () => {
    const [old, current] = await db
      .insert(merchants)
      .values(
        ["Vella", "Nova"].map((name) => ({
          ledgerId: personal,
          normalizedName: name.toUpperCase(),
          displayName: name,
          categorySource: "none" as const,
          isConfirmed: false,
          transactionCount: 0,
        })),
      )
      .returning();
    await bill(2, "-50", { merchantId: old?.id });
    await bill(1, "-51", { merchantId: old?.id });
    await bill(0, "-52", { merchantId: current?.id });
    expect(await electricity()).toMatchObject({ company: "Nova", every: 1 });
    expect((await electricity()).bills).toHaveLength(3);
  });

  test("a refund, a pending or an excluded movement is not a bill", async () => {
    await bills(["-50", "-51", "-52"]);
    await bill(1, "20");
    await bill(0, "-9", { status: "pending" });
    await bill(0, "-9", { isExcluded: true });
    expect((await electricity()).bills.map((row) => row.amount)).toEqual([
      "50.00",
      "51.00",
      "52.00",
    ]);
  });

  test("deleting the category takes the choice where its movements go", async () => {
    const waste = slug("subministraments-residus");
    const other = slug("subministraments-internet-i-telefon");
    await follow(personal, waste, "m³");
    await deleteCategory(waste, personal, other);
    expect(await db.select().from(utilities)).toMatchObject([
      { categoryId: other, unit: "m³" },
    ]);
  });
});

describe("what is typed", () => {
  test("a doubtful consumption is not saved until it is confirmed", async () => {
    const ids = await bills(["-50", "-50", "-50"]);
    const reading = (quantity: string) => ({ quantity, energy: null });
    await saveReading(await electricity(), ids[0] ?? 0, reading("200"), false);

    const result = await saveReading(await electricity(), ids[2] ?? 0, reading("2210"), false);
    expect(result).toMatchObject({ state: "doubt", doubt: { instead: "221" } });
    expect((await electricity()).bills.at(-1)?.quantity).toBeNull();

    await saveReading(await electricity(), ids[2] ?? 0, reading("2210"), true);
    expect(Number((await electricity()).bills.at(-1)?.quantity)).toBe(2210);
  });

  test("emptying a box deletes it, and one-off stays", async () => {
    const [id = 0] = await bills(["-50", "-50", "-50"]);
    await saveReading(await electricity(), id, { quantity: "200", energy: "28.40" }, false);
    await setOneOff(await electricity(), id, true);
    await saveReading(await electricity(), id, { quantity: null, energy: null }, false);
    expect(await db.select().from(utilityBills)).toMatchObject([
      { transactionId: id, quantity: null, energyAmount: null, isOneOff: true },
    ]);
  });

  test("a bill that shot up stops being so when it is one-off", async () => {
    const ids = await bills(["-50", "-50", "-50", "-90"]);
    expect((await electricity()).last?.hasSpiked).toBe(true);
    await setOneOff(await electricity(), ids[3] ?? 0, true);
    const after = await electricity();
    expect(after.last?.hasSpiked).toBe(false);
    expect(after.coming[0]?.amount).toBe("50.00");
  });
});

describe("in Previsió", () => {
  const horizon = shiftMonths(TODAY, 2);
  const flow = () => expectedFlow(personal, horizon, TODAY);

  async function confirmed() {
    await detectRecurring(personal);
    const [series] = await db.select().from(recurringSeries);
    if (!series) throw new Error("calia una sèrie");
    await confirmSeries(series.id, { cadence: "monthly", amountMode: "exact" });
    return series.id;
  }

  test("a utility takes the place of its series, and leaves the daily spending", async () => {
    await bills(["-60", "-60", "-60", "-60", "-60", "-90"]);
    // Without a series, its bills would be in the daily average.
    const alone = await flow();
    expect(alone.daily).toBe("0.00");
    expect(alone.events.map(({ amount }) => amount)).toEqual(["-65.00", "-65.00"]);

    await confirmed();
    const both = await flow();
    expect(both.events).toEqual(alone.events);
    expect(both.daily).toBe("0.00");
    expect(both.events[0]).toMatchObject({
      label: "Electricitat",
      utilityId: slug(ELECTRICITY),
      day: shiftMonths(TODAY, 1),
    });
  });

  test("what is not followed goes on as before", async () => {
    await bills(["-60", "-60", "-60", "-60", "-60", "-90"]);
    const seriesId = await confirmed();
    await bill(2, "-365", { category: slug("restauracio-restaurants") });
    expect(Number((await flow()).daily)).toBeCloseTo(1, 1);

    await unfollow(personal, slug(ELECTRICITY));
    const { events } = await flow();
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.utilityId === null)).toBe(true);
    expect(events[0]?.amount).toBe("-60.00");

    // Paused by somebody: following it does not bring it back.
    await follow(personal, slug(ELECTRICITY), "kWh");
    await db
      .update(recurringSeries)
      .set({ includeInForecast: false })
      .where(eq(recurringSeries.id, seriesId));
    expect((await flow()).events).toEqual([]);
  });

  test("the alert of a changed amount gives way to the one of the utility", async () => {
    await bills(["-60", "-60", "-60", "-60"]);
    await confirmed();
    await bill(0, "-90");
    await detectRecurring(personal);
    await checkUtilities(personal, TODAY);
    expect((await db.select().from(alerts)).map(({ type }) => type)).toEqual(["utility_spike"]);
  });
});

describe("the alert", () => {
  const read = () => db.select().from(alerts);

  test.each([
    ["20 % and 16 € over", ["-80", "-80", "-80", "-96"], 0],
    ["29 % and 23 € over", ["-80", "-80", "-80", "-103"], 1],
    ["40 % and 6 € over", ["-15", "-15", "-15", "-21"], 0],
  ] as const)("%s", async (_name, amounts, expected) => {
    await bills([...amounts]);
    expect(await checkUtilities(personal, TODAY)).toBe(expected);
    expect(await read()).toHaveLength(expected);
  });

  test("is one per bill, never urgent, and says why", async () => {
    await bills(["-80", "-80", "-80", "-103"]);
    await checkUtilities(personal, TODAY);
    expect(await checkUtilities(personal, TODAY)).toBe(0);
    const [alert] = await read();
    expect(alert).toMatchObject({ severity: "warning", status: "new", notifiedAt: null });
    expect(alert?.title).toContain("La factura d'electricitat");
    expect(alert?.body).toBe("Són 103,00\u00a0€ i n'esperàvem uns 80\u00a0€.");
    // The hourly job leaves it for the digest.
    expect(await notifyPending(true)).toBe("Cap avís pendent d'enviar");
  });

  test("dismissing a bill says nothing about the next one", async () => {
    await bills(["-80", "-80", "-80", "-80"]);
    const first = await bill(0, "-103");
    await checkUtilities(personal, TODAY);
    await db.update(alerts).set({ status: "dismissed" });
    expect(await checkUtilities(personal, TODAY)).toBe(0);
    expect((await read())[0]?.status).toBe("dismissed");

    // A month later comes a cheaper one, and still far over.
    await db
      .update(transactions)
      .set({ bookingDate: shiftMonths(TODAY, -1) })
      .where(eq(transactions.id, first));
    const second = await bill(0, "-120");
    expect(await checkUtilities(personal, TODAY)).toBe(1);
    const rows = await read();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "new", payload: { transaction_id: second } });
  });

  test("is over with a normal bill, a higher percentage or nobody following", async () => {
    const session = await person("fa@exemple.cat", { [personal]: "editor" });
    const url = `/e/personal/subministraments/${slug(ELECTRICITY)}`;
    const send = (path: string, body: string) =>
      requestAs(session, `${url}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
    const status = async () => (await read())[0]?.status;
    await bills(["-80", "-80", "-80", "-80"]);
    const id = await bill(0, "-103");
    await checkUtilities(personal, TODAY);
    expect(await status()).toBe("new");

    await send("/avis", "avis=40");
    expect(await status()).toBe("resolved");
    await send("/avis", "avis=25");
    expect(await status()).toBe("new");
    await send("/deixa", "");
    expect(await status()).toBe("resolved");

    await follow(personal, slug(ELECTRICITY), "kWh");
    await checkUtilities(personal, TODAY);
    expect(await status()).toBe("new");
    await db
      .update(transactions)
      .set({ bookingDate: shiftMonths(TODAY, -1) })
      .where(eq(transactions.id, id));
    await bill(0, "-81");
    await checkUtilities(personal, TODAY);
    expect(await status()).toBe("resolved");
  });

  test("Avisos answers it: opens the utility, and one-off for who can edit", async () => {
    await bills(["-80", "-80", "-80", "-103"]);
    await checkUtilities(personal, TODAY);
    const [alert] = await read();
    const url = `/e/personal/avisos/${alert?.id}`;
    const viewer = await person("mira@exemple.cat", { [personal]: "viewer" });
    const page = await (await requestAs(viewer, "/e/personal/avisos")).text();
    expect(page).toContain("Mira per què");
    expect(page).not.toContain("És puntual");
    expect((await requestAs(viewer, `${url}/puntual`, { method: "POST" })).status).toBe(403);
    const opened = await requestAs(viewer, `${url}/obre`, { method: "POST" });
    expect(opened.headers.get("HX-Redirect") ?? opened.headers.get("location")).toBe(
      `/e/personal/subministraments/${slug(ELECTRICITY)}`,
    );

    const editor = await person("fa@exemple.cat", { [personal]: "editor" });
    expect((await requestAs(editor, `${url}/puntual`, { method: "POST" })).status).toBe(200);
    expect((await read())[0]?.status).toBe("resolved");
    expect((await electricity()).last?.bill.isOneOff).toBe(true);
    expect((await requestAs(editor, `${url}/puntual`, { method: "POST" })).status).toBe(409);
  });
});

describe("who gets in", () => {
  let ids: number[] = [];
  const form = (values: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values).toString(),
  });
  const base = (code: string) => `/e/${code}/subministraments`;
  const pages = (code: string) => {
    const one = `${base(code)}/${slug(ELECTRICITY)}`;
    return [
      base(code),
      one,
      `${one}/consums`,
      `${one}/factures/${ids[0]}`,
      `${base(code)}/tria`,
    ];
  };
  const actions = (code: string): [string, RequestInit][] => {
    const one = `${base(code)}/${slug(ELECTRICITY)}`;
    const reading = form({ consum: "210", energia: "29,82" });
    return [
      [`${one}/factures/${ids[0]}/consum`, reading],
      [`${one}/factures/${ids[0]}/fila`, reading],
      [`${one}/factures/${ids[0]}`, reading],
      [`${one}/factures/${ids[0]}/puntual`, form({ puntual: "si" })],
      [`${one}/avis`, form({ avis: "40" })],
      [`${base(code)}/tria`, form({ categoria: String(slug(ELECTRICITY)), unitat: "" })],
      [`${one}/deixa`, form({})],
    ];
  };

  beforeEach(async () => {
    ids = await bills(["-50", "-50", "-50"]);
  });

  test("without access, everything answers as an espai that does not exist", async () => {
    const session = await person("admin@exemple.cat", { [calella]: "admin" }, true);
    const urls = pages("personal")
      .map((url): [string, RequestInit] => [url, {}])
      .concat(actions("personal"));
    for (const [url, init] of urls) {
      const denied = await requestAs(session, url, init);
      const missing = await requestAs(session, url.replace("personal", "enlloc"), init);
      expect(denied.status, url).toBe(404);
      expect(missing.status, url).toBe(404);
      const neutral = (text: string) =>
        text.replaceAll("personal", "X").replaceAll("enlloc", "X");
      expect(neutral(await denied.text()), url).toBe(neutral(await missing.text()));
    }
    // Nor through an espai it can open.
    for (const [url, init] of [
      ...pages("calella")
        .slice(1, 4)
        .map((page): [string, RequestInit] => [page, {}]),
      ...actions("calella"),
    ]) {
      expect((await requestAs(session, url, init)).status, url).toBe(404);
    }
    expect(await db.select().from(utilityBills)).toEqual([]);
    expect(await db.select().from(utilities)).toEqual([]);
  });

  test("Pot veure reads and changes nothing", async () => {
    const session = await person("mira@exemple.cat", { [personal]: "viewer" });
    for (const [url, init] of actions("personal")) {
      expect((await requestAs(session, url, init)).status, url).toBe(403);
    }
    for (const url of pages("personal").slice(0, 3)) {
      const res = await requestAs(session, url);
      expect(res.status, url).toBe(200);
      const text = await res.text();
      expect(text, url).not.toMatch(/hx-post="[^"]*subministraments/);
      expect(text, url).not.toContain('name="consum"');
      expect(text, url).not.toContain("/subministraments/tria");
    }
    expect(await db.select().from(utilityBills)).toEqual([]);
  });

  test("Pot editar writes a consumption, and the page around it moves", async () => {
    const session = await person("fa@exemple.cat", { [personal]: "editor" });
    const [cell] = actions("personal");
    const res = await requestAs(session, ...(cell ?? ["", {}]));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("0,142");
    expect(text).toContain("Tens el consum de 1 de les 3 factures");
    expect(await db.select().from(utilityBills)).toMatchObject([
      { transactionId: ids[0], quantity: "210.000", energyAmount: "29.82" },
    ]);
  });

  test("a movement that is not a bill of this utility does not exist", async () => {
    const session = await person("fa@exemple.cat", { [personal]: "editor" });
    const other = await bill(0, "-12", { category: slug("restauracio-restaurants") });
    const url = `${base("personal")}/${slug(ELECTRICITY)}/factures/${other}`;
    expect((await requestAs(session, url)).status).toBe(404);
    const res = await requestAs(session, `${url}/consum`, form({ consum: "10" }));
    expect(res.status).toBe(404);
  });

  test("a wrong figure comes back with what was typed", async () => {
    const session = await person("fa@exemple.cat", { [personal]: "editor" });
    const url = `${base("personal")}/${slug(ELECTRICITY)}/factures/${ids[0]}`;
    for (const [consum, energia] of [
      ["dotze", ""],
      ["-5", ""],
      ["200", "50,01"],
    ] as const) {
      const res = await requestAs(session, url, form({ consum, energia }));
      expect(res.status, consum).toBe(422);
      const text = await res.text();
      expect(text).toContain(`value="${consum}"`);
      expect(text).toContain('aria-invalid="true"');
    }
    expect(await db.select().from(utilityBills)).toEqual([]);
  });

  test("the percentage is one of those offered", async () => {
    const session = await person("fa@exemple.cat", { [personal]: "editor" });
    const url = `${base("personal")}/${slug(ELECTRICITY)}/avis`;
    expect((await requestAs(session, url, form({ avis: "-3" }))).status).toBe(422);
    await requestAs(session, url, form({ avis: "40" }));
    const [row] = await db
      .select()
      .from(utilities)
      .where(
        and(eq(utilities.ledgerId, personal), eq(utilities.categoryId, slug(ELECTRICITY))),
      );
    expect(row).toMatchObject({ alertPct: 40, unit: "kWh", isActive: true });
  });
});
