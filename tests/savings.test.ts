/**
 * Estalvi against the database: what counts as saved, what a closed month
 * keeps, and who can touch it.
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
  savingsStamps,
  transactions,
  userLedgerPermissions,
  users,
  type LedgerRole,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { addMonths, todayLocal } from "../src/lib/time.ts";
import {
  challengeBoard,
  goalChoice,
  placeDueStamps,
  placeStamp,
  removeChallenge,
  savingsView,
  setChallenge,
  setGoal,
  type ClosedMonth,
  type OpenMonth,
} from "../src/services/savings.ts";
import { seedCategories } from "../src/services/seed.ts";
import { PASSWORD, requestAs, signIn } from "./helpers.ts";

const TODAY = "2026-11-18";

let personal = 0;
let calella = 0;
let slugs = new Map<string, number>();
const accountOf = new Map<number, number[]>();
let key = 0;

async function movement(
  day: string,
  amount: string,
  options: {
    slug?: string;
    ledger?: number;
    account?: number;
    group?: string;
    reportingDate?: string;
    status?: "booked" | "pending";
    isExcluded?: boolean;
  } = {},
): Promise<number> {
  const ledgerId = options.ledger ?? personal;
  key += 1;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: accountOf.get(ledgerId)?.[options.account ?? 0] ?? 0,
      ledgerId,
      dedupKey: `k-${key}`,
      source: "enablebanking",
      bookingDate: day,
      reportingDate: options.reportingDate ?? null,
      amount,
      currency: "EUR",
      status: options.status ?? "booked",
      description: "Moviment",
      normalizedDescription: "MOVIMENT",
      counterparty: "",
      bankTransactionCode: "",
      categoryId: options.slug ? (slugs.get(options.slug) ?? null) : null,
      categorySource: options.slug ? "user" : "none",
      needsReview: false,
      transferGroupId: options.group ?? null,
      notes: "",
      tags: [],
      isExcluded: options.isExcluded ?? false,
      raw: {},
    })
    .returning({ id: transactions.id });
  return row?.id ?? 0;
}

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

const open = async (today = TODAY, month?: string) =>
  (await savingsView(personal, today, month)) as OpenMonth;
const closed = async (month: string, today = TODAY) => {
  const view = await savingsView(personal, today, month);
  expect(view.kind).toBe("closed");
  return view as ClosedMonth;
};

beforeEach(async () => {
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  // The goals, challenges and stamps go with it.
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
        savingsEnabled: true,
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
  accountOf.clear();
  for (const ledgerId of [personal, calella]) {
    const own = await db
      .insert(accounts)
      .values(
        ["a", "b"].map((name) => ({
          connectionId: connection?.id ?? 0,
          ledgerId,
          ebAccountUid: `${ledgerId}-${name}`,
          name,
          product: "",
          iban: "ES00",
          currency: "EUR",
          cashAccountType: "CACC",
          usage: "PRIV",
          isActive: true,
          raw: {},
        })),
      )
      .returning();
    accountOf.set(
      ledgerId,
      own.map((row) => row.id),
    );
  }
});

const PAYROLL = "ingressos-del-treball-nomina";
const RESTAURANT = "restauracio-restaurants";

describe("what a month saved", () => {
  beforeEach(async () => {
    await setGoal(personal, "500.00", TODAY);
    await movement("2026-11-02", "2000.00", { slug: PAYROLL });
    await movement("2026-11-05", "-300.00", { slug: RESTAURANT });
  });

  test("what goes to another espai leaves, and what comes from one stays", async () => {
    const out = "11111111-1111-4111-8111-111111111111";
    await movement("2026-11-06", "-400.00", { group: out });
    await movement("2026-11-06", "400.00", { group: out, ledger: calella });
    const back = "22222222-2222-4222-8222-222222222222";
    await movement("2026-11-07", "150.00", { group: back });
    await movement("2026-11-07", "-150.00", { group: back, ledger: calella });

    const view = await open();
    expect(view.saving).toMatchObject({
      income: "2000.00",
      variable: "300.00",
      transfers: "-250.00",
      saved: "1450.00",
    });
    expect(view.points.findLast((point) => point.real !== null)?.real).toBe("1450.00");
  });

  test("moving money between accounts of the espai changes nothing", async () => {
    const group = "33333333-3333-4333-8333-333333333333";
    await movement("2026-11-06", "-400.00", { group });
    await movement("2026-11-06", "400.00", { group, account: 1 });

    expect((await open()).saving).toMatchObject({ transfers: "0.00", saved: "1700.00" });
  });

  test("an investment is saving, not spending", async () => {
    await movement("2026-11-06", "-200.00", { slug: "serveis-financers-inversio" });

    const view = await open();
    expect(view.saving).toMatchObject({ invested: "200.00", saved: "1700.00" });
    expect(view.points.findLast((point) => point.real !== null)?.real).toBe("1700.00");
  });

  test("pending and excluded movements stay out", async () => {
    await movement("2026-11-06", "-10.00", { status: "pending" });
    await movement("2026-11-06", "-20.00", { isExcluded: true });

    expect((await open()).saving.saved).toBe("1700.00");
  });

  test("a payroll moved to the next month counts there", async () => {
    await movement("2026-10-29", "2100.00", { slug: PAYROLL, reportingDate: "2026-11-01" });

    expect((await open()).saving.income).toBe("4100.00");
    expect((await goalChoice(personal, TODAY)).history).toEqual([]);
  });
});

describe("goals and closed months", () => {
  test("a new goal leaves the closed months as they were", async () => {
    await movement("2026-09-05", "600.00", { slug: PAYROLL });
    await setGoal(personal, "500.00", "2026-09-10");
    await setGoal(personal, "900.00", TODAY);

    expect((await closed("2026-09")).goalMonth).toMatchObject({
      goal: "500.00",
      saved: "600.00",
    });
    const view = await open();
    expect(view.goalMonth.goal).toBe("900.00");
    expect(view.previousGoal).toBe("500.00");
  });

  test("setting it twice in a month keeps the last", async () => {
    await setGoal(personal, "500.00", TODAY);
    await setGoal(personal, "450.00", TODAY);
    expect((await open()).goalMonth.goal).toBe("450.00");
  });

  test("the month before stays open until the third", async () => {
    await setGoal(personal, "500.00", "2026-10-10");
    expect((await open("2026-11-02", "2026-10")).kind).toBe("open");
    expect((await savingsView(personal, "2026-11-03", "2026-10")).kind).toBe("closed");
  });

  test("a month without a goal shows the open one", async () => {
    expect((await savingsView(personal, TODAY)).kind).toBe("none");
    await setGoal(personal, "500.00", TODAY);
    expect((await open(TODAY, "2025-01")).goalMonth.month).toBe("2026-11");
  });
});

describe("stamps", () => {
  let expense = 0;

  beforeEach(async () => {
    await setGoal(personal, "500.00", "2026-08-10");
    for (const month of ["2026-08", "2026-09", "2026-10"]) {
      await movement(`${month}-05`, "900.00", { slug: PAYROLL });
    }
    expense = await movement("2026-10-06", "-100.00", { slug: RESTAURANT });
  });

  test("a stamp keeps its figures whatever happens to the movements", async () => {
    await placeStamp(personal, "2026-10", TODAY);
    await db
      .update(transactions)
      .set({ amount: "-700.00" })
      .where(eq(transactions.id, expense));

    const view = await closed("2026-10");
    expect(view.goalMonth).toMatchObject({ saved: "800.00", stamped: true });
    expect(view.standing).toMatchObject({ state: "achieved", streak: 3 });
  });

  test("placing it twice leaves one", async () => {
    await placeStamp(personal, "2026-10", TODAY);
    await placeStamp(personal, "2026-10", TODAY);
    expect(await db.select().from(savingsStamps)).toHaveLength(1);
  });

  test("a missed, open or unknown month has none to place", async () => {
    await db
      .update(transactions)
      .set({ amount: "-700.00" })
      .where(eq(transactions.id, expense));
    for (const month of ["2026-10", "2026-11", "2026-01"]) {
      expect(placeStamp(personal, month, TODAY)).rejects.toThrow("cap segell");
    }
  });

  test("the job leaves last month for the person and places the older ones", async () => {
    expect(await placeDueStamps(personal, TODAY)).toBe(2);
    expect(await placeDueStamps(personal, TODAY)).toBe(0);
    const view = await open();
    expect(view.pendingStamp).toBe("2026-10");
    expect(view.book).toMatchObject({ stamps: 2, saved: "2600.00" });
  });
});

describe("challenges", () => {
  const dining = () => slugs.get("restauracio") ?? 0;

  beforeEach(async () => {
    await setGoal(personal, "100.00", "2026-10-01");
  });

  test("the spending of the subcategories counts, and the limit is not enough", async () => {
    await setChallenge(personal, dining(), "60.00", "2026-10-01");
    await movement("2026-10-05", "-60.00", { slug: RESTAURANT });
    await movement("2026-11-05", "-59.99", { slug: RESTAURANT });

    expect((await closed("2026-10")).challenges).toMatchObject([
      { spent: "60.00", limit: "60.00", met: false },
    ]);
    expect((await open()).board?.challenges).toMatchObject([{ spent: "59.99", met: true }]);
  });

  test("removing one leaves the months it was in force", async () => {
    await setChallenge(personal, dining(), "60.00", "2026-10-01");
    await removeChallenge(personal, dining(), TODAY);

    expect((await challengeBoard(personal, TODAY)).challenges).toEqual([]);
    expect((await closed("2026-10")).challenges).toHaveLength(1);
    expect(removeChallenge(personal, dining(), TODAY)).rejects.toThrow("no existeix");
  });

  test("there are at most three, and only of whole spending categories", async () => {
    const roots = await db
      .select()
      .from(categories)
      .where(and(eq(categories.ledgerId, personal), eq(categories.kind, "expense")));
    const tops = roots.filter((row) => row.parentId === null).map((row) => row.id);
    for (const id of tops.slice(0, 3)) await setChallenge(personal, id, "50.00", TODAY);

    expect(setChallenge(personal, tops[3] ?? 0, "50.00", TODAY)).rejects.toThrow("3 reptes");
    await setChallenge(personal, tops[0] ?? 0, "40.00", TODAY);
    expect((await challengeBoard(personal, TODAY)).challenges).toHaveLength(3);

    for (const slug of [RESTAURANT, PAYROLL]) {
      expect(setChallenge(personal, slugs.get(slug) ?? 0, "50.00", TODAY)).rejects.toThrow();
    }
  });

  test("a category of another espai does not exist", async () => {
    await seedCategories(calella);
    const [foreign] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.ledgerId, calella), eq(categories.slug, "restauracio")));
    expect(setChallenge(personal, foreign?.id ?? 0, "50.00", TODAY)).rejects.toThrow();
  });
});

describe("who gets in", () => {
  const form = (values: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values).toString(),
  });
  const actions = (code: string): [string, RequestInit][] => [
    [`/e/${code}/estalvi/objectiu`, form({ import: "500" })],
    [
      `/e/${code}/estalvi/reptes`,
      form({ categoria: String(slugs.get("restauracio")), limit: "60" }),
    ],
    [`/e/${code}/estalvi/reptes/${slugs.get("restauracio")}/treu`, form({})],
    [`/e/${code}/estalvi/segell`, form({ mes: "2026-10" })],
  ];

  test("without access, everything answers as an espai that does not exist", async () => {
    const session = await person("admin@exemple.cat", { [calella]: "admin" }, true);
    const urls: [string, RequestInit][] = [
      "",
      "/objectiu",
      "/fragment/objectiu",
      "/fragment/reptes",
    ]
      .map((path): [string, RequestInit] => [`/e/personal/estalvi${path}`, {}])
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
  });

  test("Pot veure reads and changes nothing", async () => {
    const session = await person("mira@exemple.cat", { [personal]: "viewer" });
    for (const [url, init] of actions("personal")) {
      expect((await requestAs(session, url, init)).status, url).toBe(403);
    }
    expect((await savingsView(personal, todayLocal())).kind).toBe("none");

    await setGoal(personal, "500.00", todayLocal());
    await setChallenge(personal, slugs.get("restauracio") ?? 0, "60.00", todayLocal());
    const res = await requestAs(session, "/e/personal/estalvi");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("menys de 60");
    expect(text).not.toContain("/estalvi/reptes");
    expect(text).not.toContain("/estalvi/objectiu");
  });

  test("Pot classificar sets the goal, a challenge and the stamp", async () => {
    const session = await person("fa@exemple.cat", { [personal]: "editor" });
    const today = todayLocal();
    const twoAgo = addMonths(today.slice(0, 7), -2);
    await movement(`${twoAgo}-05`, "900.00", { slug: PAYROLL });
    await setGoal(personal, "100.00", `${twoAgo}-10`);

    const [goal, challenge, removal] = actions("personal");
    const saved = await requestAs(session, ...(goal ?? ["", {}]));
    expect(saved.headers.get("Location")).toBe("/e/personal/estalvi");
    expect((await requestAs(session, ...(challenge ?? ["", {}]))).status).toBe(200);
    expect((await challengeBoard(personal, today)).challenges).toHaveLength(1);
    expect((await requestAs(session, ...(removal ?? ["", {}]))).status).toBe(200);
    expect((await challengeBoard(personal, today)).challenges).toHaveLength(0);

    const stamp = await requestAs(session, "/e/personal/estalvi/segell", form({ mes: twoAgo }));
    expect(stamp.status).toBe(200);
    expect(await db.select().from(savingsStamps)).toMatchObject([
      { month: twoAgo, saved: "900.00", goal: "100.00" },
    ]);
  });

  test("where Estalvi is off nothing answers, and what there was is kept", async () => {
    const session = await person("tot@exemple.cat", { [personal]: "admin" });
    await setGoal(personal, "500.00", todayLocal());
    const nav = 'href="/e/personal/estalvi"';
    const toggle = (value: string) =>
      requestAs(session, "/e/personal/configuracio", form({ savings_enabled: value }));

    const off = await (await toggle("0")).text();
    expect(off).toMatch(/id="nav-estalvi" hx-swap-oob="true"/);
    expect(off).not.toContain(nav);
    for (const [url, init] of [["/e/personal/estalvi", {}], ...actions("personal")] as const) {
      expect((await requestAs(session, url, init)).status, url).toBe(404);
    }
    expect(await (await requestAs(session, "/e/personal")).text()).not.toContain(nav);
    const search = await requestAs(session, "/e/personal/cerca?q=segells");
    expect(await search.text()).not.toContain("/e/personal/estalvi");

    // The sidebar and Més.
    expect((await (await toggle("1")).text()).split(nav)).toHaveLength(3);
    expect(await (await requestAs(session, "/e/personal/estalvi")).text()).toContain("500,00");
  });

  test("a wrong amount comes back with what was typed", async () => {
    const session = await person("fa@exemple.cat", { [personal]: "editor" });
    for (const typed of ["dotze", "0", "-5", "1000000"]) {
      const res = await requestAs(
        session,
        "/e/personal/estalvi/objectiu",
        form({ import: typed }),
      );
      expect(res.status, typed).toBe(422);
      const text = await res.text();
      expect(text).toContain(`value="${typed}"`);
      expect(text).toContain('aria-invalid="true"');
    }
    expect((await savingsView(personal, todayLocal())).kind).toBe("none");
  });
});
