/**
 * Subministraments against the database: which movements are bills, what is
 * followed, what gets saved, and who can touch it.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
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
