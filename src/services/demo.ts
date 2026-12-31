/**
 * Sample data.
 *
 * Eighteen months of transactions looking just like Santander's, so that it
 * can be tried without bank credentials. It is deterministic: the same seed
 * always gives the same result.
 *
 * A translation of `backend/app/services/demo.py`. The data tables were
 * generated from that file.
 *
 * **It does nothing if there are already accounts**: real data cannot be
 * loaded over by mistake.
 */

import { and, eq, inArray } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  accounts,
  balances,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
  utilityBills,
  type LedgerRole,
} from "../db/schema/index.ts";
import { hashPassword } from "../lib/auth.ts";
import { Decimal, toMoneyString } from "../lib/money.ts";
import { addDays, addMonths, todayLocal } from "../lib/time.ts";
import { classifyPending } from "./classification.ts";
import { resolveCounterparty } from "./contraparts.ts";
import { checkOverdrafts } from "./forecast.ts";
import { rememberMerchantChoice } from "./merchants.ts";
import { normalizeDescription } from "./normalization.ts";
import { checkUtilities } from "./utility-alerts.ts";
import {
  checkMissingBills,
  confirmSeries,
  createSeriesManual,
  detectRecurring,
} from "./recurring.ts";
import { addTag } from "./tags.ts";
import { placeDueStamps, setChallenge, setGoal } from "./savings.ts";
import { seedLedgers } from "./seed.ts";
import { detectTransfers } from "./transfers.ts";

/** [concept, minimum amount, maximum amount, category slug] */
const Expenses: readonly (readonly [string, number, number, string])[] = [
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN MERCADONA, BARCELONA",
    -90,
    -25,
    "alimentacio-supermercat",
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN CARREFOUR EXPRESS, BARCELONA",
    -45,
    -12,
    "alimentacio-supermercat",
  ],
  ["PAGO MOVIL EN BAR EL RACO", -18, -6, "restauracio-bars-i-cafeteries"],
  ["COMPRA TARJ. 5402XXXXXXXX1234 EN REPSOL, GIRONA", -70, -40, "transport-combustible"],
  ["COMPRA TARJ. 5402XXXXXXXX1234 EN AMAZON EU SARL, MADRID", -60, -10, "compres-electronica"],
  ["PAGO MOVIL EN FARMACIA CENTRAL", -25, -8, "salut-farmacia"],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN DECATHLON, BARCELONA",
    -80,
    -15,
    "oci-i-cultura-esport-i-gimnas",
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN RESTAURANT CAN SOLER, BARCELONA",
    -55,
    -18,
    "restauracio-restaurants",
  ],
  ["COMPRA TARJ. 5402XXXXXXXX5678 EN ZARA, BARCELONA", -70, -15, "compres-roba-i-calcat"],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN CINESA DIAGONAL, BARCELONA",
    -28,
    -8,
    "oci-i-cultura-cinema-i-espectacles",
  ],
  ["COMPRA TARJ. 5402XXXXXXXX1234 EN TMB, BARCELONA", -12, -2, "transport-transport-public"],
  ["COMPRA TARJ. 5402XXXXXXXX5678 EN IKEA, HOSPITALET", -90, -20, "compres-llar-i-bricolatge"],
  ["COMPRA TARJ. 5402XXXXXXXX1234 EN FNAC, BARCELONA", -40, -10, "compres-regals"],
  ["PEAJE AP-7 PEATGE", -15, -4, "transport-peatges-i-parquing"],
];

/** It went up four months ago: Subscripcions says so. */
const NETFLIX = "RECIBO NETFLIX INTERNATIONAL B.V.";
const NETFLIX_ROSE = 4;
const NETFLIX_PRICE = "-14.99";

/** [concept, amount, every how many days, workspace, category slug] */
const Recurring: readonly (readonly [string, string, number, string, string])[] = [
  [
    "ADEUDO POR DOMICILIACION DE ENDESA ENERGIA XXI SLU",
    "-72.40",
    30,
    "personal",
    "subministraments-electricitat",
  ],
  [NETFLIX, "-12.99", 30, "personal", "oci-i-cultura-subscripcions"],
  ["RECIBO SPOTIFY AB", "-11.99", 30, "personal", "oci-i-cultura-subscripcions"],
  [
    "ADEUDO POR DOMICILIACION DE AGBAR AIGUES",
    "-38.10",
    61,
    "calella",
    "subministraments-aigua",
  ],
  [
    "ADEUDO POR DOMICILIACION DE COMUNITAT DE PROPIETARIS",
    "-45.00",
    30,
    "calella",
    "habitatge-comunitat",
  ],
  [
    "ADEUDO POR DOMICILIACION DE SEGURCAIXA ADESLAS",
    "-58.20",
    30,
    "pardals",
    "salut-asseguranca-medica",
  ],
];

/**
 * [concept, amount, every how many days or `null` if one-off, workspace,
 * category slug]
 *
 * Transfers to a person, not to a merchant: this is the case that shows why
 * recurrence cannot hang off whoever receives the money. Maria pays the rent
 * every month (recurring, housing category) and we also paid her for a dinner
 * one Saturday (one-off, restaurant category): same actor, each in its own
 * category, and only the first one generates a series.
 */
const PERSONAL_TRANSFERS: readonly (readonly [
  string,
  string,
  number | null,
  string,
  string,
])[] = [
  [
    "TRANSFERENCIA A MARIA GARCIA LOPEZ, LLOGUER",
    "-350.00",
    30,
    "personal",
    "habitatge-lloguer-o-hipoteca",
  ],
  [
    "TRANSFERENCIA A MARIA GARCIA LOPEZ, SOPAR DISSABTE",
    "-42.50",
    null,
    "personal",
    "restauracio-restaurants",
  ],
];

/**
 * The utilities of Pardals: two years of bills that follow the weather, with a
 * last electricity bill that shoots up. By calendar month, January first; the
 * first list is the older year.
 */
const KWH = [
  [312, 298, 262, 214, 176, 168, 204, 221, 187, 172, 193, 238],
  [305, 301, 254, 221, 181, 175, 223, 238, 190, 178, 204, 240],
] as const;
const GAS = [
  [148.2, 139.9, 131.75, 96.4, 61.4, 44.8, 28.15, 27.2, 26.3, 45.1, 63.9, 106.05],
  [139.6, 131.8, 124.1, 90.8, 57.85, 42.6, 27.4, 27.15, 26.95, 43.6, 60.2, 99.9],
] as const;
const WATER = [
  [40.1, 37.9, 38.2, 38.45, 39.8, 41.2, 44.4, 47.6, 44.85, 42.1, 41.2, 39.8],
  [40.35, 38.7, 38.9, 39.1, 40.95, 42.85, 46, 49.2, 46.1, 43.05, 41.7, 40.35],
] as const;
const ELECTRICITY_BILL = "ADEUDO POR DOMICILIACION DE ENDESA ENERGIA XXI SLU";
const Utilities: readonly (readonly [string, string])[] = [
  [ELECTRICITY_BILL, "subministraments-electricitat"],
  ["ADEUDO POR DOMICILIACION DE NATURGY IBERIA SA", "subministraments-gas"],
  ["ADEUDO POR DOMICILIACION DE AGBAR AIGUES", "subministraments-aigua"],
];

interface DemoBill {
  day: string;
  description: string;
  amount: Decimal;
  reading?: { quantity: string; energy: string };
}

const seasonal = (table: readonly (readonly number[])[], day: string, monthsAgo: number) =>
  table[monthsAgo < 12 ? 1 : 0]?.[Number(day.slice(5, 7)) - 1] ?? 0;

function utilityBillsFor(today: string): DemoBill[] {
  const bills: DemoBill[] = [];
  const charged = (day: string, monthsAgo: number) => {
    const latest = today.slice(8) >= day ? today.slice(0, 7) : addMonths(today.slice(0, 7), -1);
    return `${addMonths(latest, -monthsAgo)}-${day}`;
  };
  for (let ago = 23; ago >= 0; ago -= 1) {
    const day = charged("05", ago);
    const usual = seasonal(KWH, day, ago);
    const kwh = ago === 0 ? Math.round(usual * 1.38) : usual;
    const energy = new Decimal(kwh).times(ago < 4 ? "0.158" : "0.142").toDecimalPlaces(2);
    bills.push({
      day,
      description: ELECTRICITY_BILL,
      // Standing charge, electricity tax, meter rental and IVA.
      amount: energy.plus("14.10").times("1.0511").plus("0.81").times("1.21").negated(),
      // Some are left without it, to have something to type.
      ...(ago < 18 && ago !== 8
        ? { reading: { quantity: String(kwh), energy: toMoneyString(energy) } }
        : {}),
    });
    if (ago % 2 === 1) continue;
    for (const [index, table, on] of [
      [1, GAS, "20"],
      [2, WATER, "18"],
    ] as const) {
      const bill = charged(on, ago);
      bills.push({
        day: bill,
        description: Utilities[index]?.[0] ?? "",
        amount: new Decimal(seasonal(table, bill, ago)).negated(),
      });
    }
  }
  return bills;
}

const PAYROLL = "NOMINA MES EMPRESA EXEMPLE SL";

/** What Personal puts into Pardals every month. */
const CONTRIBUTION = "TRANSFERENCIA A FAVOR DE LLAR PARDALS";

/** [concept, amount, workspace, category slug]. Monthly, like the payroll. */
const Income: readonly (readonly [string, string, string, string])[] = [
  [
    "TRANSFERENCIA RECIBIDA LLOGUER PIS CARRER MAJOR",
    "420.00",
    "calella",
    "rendes-lloguers-cobrats",
  ],
  [
    "TRANSFERENCIA RECIBIDA APORTACIO MENSUAL",
    // Personal pays it: the pair is what both forecasts expect every month.
    // Not 350: that is the rent paid to Maria, and the detector would pair them.
    "275.50",
    "pardals",
    "altres-ingressos-ingressos-diversos",
  ],
  [
    // Whoever shares Pardals pays from a bank this installation does not know,
    // so nothing pairs it and it stays income.
    "TRANSFERENCIA RECIBIDA PARELLA APORTACIO",
    "240.00",
    "pardals",
    "altres-ingressos-ingressos-diversos",
  ],
];

/**
 * Fixed purchases, outside the random pool, so the tag list is the same
 * every time. [concept, amount, workspace, category slug, tag, days ago]
 */
const Tagged: readonly (readonly [string, string, string, string, string, number])[] = [
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN VUELING AIRLINES, BARCELONA",
    "-86.40",
    "personal",
    "oci-i-cultura-viatges-i-vacances",
    "vacances",
    40,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN VUELING AIRLINES, BARCELONA",
    "-124.00",
    "personal",
    "oci-i-cultura-viatges-i-vacances",
    "vacances",
    120,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN HOTEL CALA SANT FRANCESC, BLANES",
    "-210.00",
    "personal",
    "oci-i-cultura-viatges-i-vacances",
    "vacances",
    38,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX5678 EN LEROY MERLIN, CALELLA",
    "-64.30",
    "calella",
    "compres-llar-i-bricolatge",
    "casa",
    15,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX5678 EN LEROY MERLIN, CALELLA",
    "-38.90",
    "calella",
    "compres-llar-i-bricolatge",
    "casa",
    55,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX5678 EN LEROY MERLIN, CALELLA",
    "-112.00",
    "calella",
    "compres-llar-i-bricolatge",
    "casa",
    90,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN FLORISTERIA LA ROSA, BARCELONA",
    "-75.00",
    "pardals",
    "compres-regals",
    "casament",
    12,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN FLORISTERIA LA ROSA, BARCELONA",
    "-140.00",
    "pardals",
    "compres-regals",
    "casament",
    48,
  ],
  [
    "COMPRA TARJ. 5402XXXXXXXX1234 EN JOIERIA ROCA, BARCELONA",
    "-890.00",
    "pardals",
    "compres-regals",
    "casament",
    70,
  ],
];

/**
 * A merchant that is remembered but not confirmed, so the review tray has a
 * short queue. Not part of `Expenses`: those merchants are confirmed.
 */
const REVIEW_DESCRIPTION = "COMPRA TARJ. 5402XXXXXXXX1234 EN BONPREU ESCLAT, CALELLA";
const REVIEW_SLUG = "alimentacio-supermercat";

/** Card purchases still pending at the bank, one per workspace. */
const Pending: readonly (readonly [string, string, string])[] = [
  ["personal", "COMPRA TARJ. 5402XXXXXXXX1234 EN MERCADONA, BARCELONA", "-23.40"],
  ["calella", "COMPRA TARJ. 5402XXXXXXXX5678 EN ZARA, BARCELONA", "-41.00"],
  ["pardals", "COMPRA TARJ. 5402XXXXXXXX1234 EN FARMACIA CENTRAL", "-9.15"],
];

/** A company that had never charged Pardals: Rebuts calls it new. */
const NEW_BILL = "RECIBO ALARMA LLAR";
const SPOTIFY = "RECIBO SPOTIFY AB";
const COMUNITAT = "ADEUDO POR DOMICILIACION DE COMUNITAT DE PROPIETARIS";
/** Far enough from the confirmed −45.00 that the 10 % tolerance does not cover it. */
const COMUNITAT_CHANGED = "-120.00";

const Balances: Record<string, string> = {
  personal: "2840.15",
  // Low on purpose: the rent series refills it, but not before variable
  // spending takes the forecast under the 0 € threshold.
  calella: "40.00",
  pardals: "1275.00",
};
const Months = 18;

const Users: readonly (readonly [string, string, boolean, Record<string, LedgerRole>])[] = [
  ["demo@exemple.cat", "Tu", true, { personal: "admin", calella: "admin", pardals: "admin" }],
  ["parella@exemple.cat", "La parella", false, { pardals: "editor" }],
  ["sogra@exemple.cat", "La sogra", false, { calella: "viewer" }],
];

/**
 * Deterministic generator.
 *
 * The Python did `random.seed(20260825)`. Here a generator of our own is used
 * because JavaScript's does not accept a seed: what matters is that repeating
 * it gives the same thing, not that it gives the same thing as the Python.
 */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

export interface DemoSummary {
  state: string;
  user?: string;
  password?: string;
  transactionList?: number;
  accountList?: number;
  transfers?: number;
}

export async function fillForTests(
  email = "demo@exemple.cat",
  password = "comptabilitat",
): Promise<DemoSummary> {
  const [anyAccount] = await db.select({ id: accounts.id }).from(accounts).limit(1);
  if (anyAccount) return { state: "ja hi havia dades; no s'ha tocat res" };

  const random = generator(20260825);
  const today = todayLocal();

  await seedLedgers();
  const workspaces = await db.select().from(ledgers);
  const byCode = new Map(workspaces.map((e) => [e.code, e]));

  // --- Users ---
  for (const [seeded, name, esAdmin, access] of Users) {
    // The demo account takes the address the caller asked for; the rest keep
    // the one in the table. These are two different values and must not share
    // a name.
    const address = seeded === "demo@exemple.cat" ? email : seeded;
    const [ja] = await db.select().from(users).where(eq(users.email, address)).limit(1);
    if (ja) continue;

    const [person] = await db
      .insert(users)
      .values({
        email: address,
        fullName: name,
        passwordHash: await hashPassword(password),
        isAdmin: esAdmin,
        isActive: true,
      })
      .returning();
    if (!person) continue;

    for (const [code, role] of Object.entries(access)) {
      const workspace = byCode.get(code);
      if (workspace) {
        await db
          .insert(userLedgerPermissions)
          .values({ userId: person.id, ledgerId: workspace.id, role: role });
      }
    }
  }

  // --- Connection and accounts ---
  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "Santander (exemple)",
      aspspName: "Santander",
      aspspCountry: "ES",
      psuType: "personal",
      ebSessionId: null,
      ebAuthState: null,
      status: "active",
      validUntil: new Date(Date.now() + 80 * 86_400_000),
      lastSyncAt: new Date(),
      lastError: "",
      createdById: null,
    })
    .returning();

  const accountList = new Map<string, { id: number; ledgerId: number }>();
  for (const [i, workspace] of workspaces.entries()) {
    const [account] = await db
      .insert(accounts)
      .values({
        connectionId: connection?.id ?? 0,
        ledgerId: workspace.id,
        ebAccountUid: `demo-uid-${workspace.code}`,
        name: `Compte ${workspace.name}`,
        product: "Compte corrent",
        iban: `ES91210004184502000513${String(30 + i).padStart(2, "0")}`,
        currency: "EUR",
        cashAccountType: "CACC",
        usage: "PRIV",
        isActive: true,
        historyStartDate: null,
        lastBookedDate: null,
        raw: {},
      })
      .returning();
    if (account) accountList.set(workspace.code, { id: account.id, ledgerId: workspace.id });
  }

  // --- Transactions ---
  let total = 0;

  const add = async (
    account: { id: number; ledgerId: number },
    day: string,
    amount: Decimal,
    description: string,
    options?: { notes?: string; status?: "booked" | "pending" },
  ) => {
    const status = options?.status ?? "booked";
    const counterparty = await resolveCounterparty(account.ledgerId, {
      description: description,
      counterparty: "",
      bookingDate: day,
    });

    await db.insert(transactions).values({
      accountId: account.id,
      ledgerId: account.ledgerId,
      entryReference: null,
      transactionId: null,
      dedupKey:
        `demo-${account.id}-${day}-${toMoneyString(amount)}-${status}-${description.slice(0, 12)}`.slice(
          0,
          64,
        ),
      source: "enablebanking",
      bookingDate: day,
      valueDate: day,
      amount: toMoneyString(amount),
      currency: "EUR",
      status,
      description: description,
      normalizedDescription: counterparty.normalizedKey.slice(0, 200),
      counterparty: "",
      bankTransactionCode: "",
      merchantId: counterparty.merchantId,
      categoryId: null,
      categorySource: "none",
      categoryConfidence: null,
      needsReview: false,
      appliedRuleId: null,
      transferGroupId: null,
      notes: options?.notes ?? "",
      tags: [],
      isExcluded: false,
      raw: {},
    });
    total += 1;
  };

  const personal = accountList.get("personal");

  for (let month = Months; month >= 0; month -= 1) {
    const base = addDays(today, -month * 30);

    // The salary, every month, and the other workspaces' income.
    if (personal) {
      await add(personal, addDays(base, 1), new Decimal("2150.00"), PAYROLL);
      await add(personal, addDays(base, 2), new Decimal("-275.50"), CONTRIBUTION);
    }
    for (const [description, amount, workspaceCode] of Income) {
      const account = accountList.get(workspaceCode);
      if (!account) continue;
      await add(account, addDays(base, 2), new Decimal(amount), description);
    }

    // Day-to-day expenses.
    for (const account of accountList.values()) {
      const howMany = 8 + Math.floor(random() * 10);
      for (let i = 0; i < howMany; i += 1) {
        const row = Expenses[Math.floor(random() * Expenses.length)];
        if (!row) continue;
        const [description, min, max] = row;
        const amount = new Decimal(min + random() * (max - min)).toDecimalPlaces(2);
        await add(account, addDays(base, Math.floor(random() * 28)), amount, description);
      }
    }

    // Recurring direct debits. Spotify stops two month-buckets ago, so the
    // confirmed series is late enough to warn and not so late that it ends.
    for (const [description, amount, days, workspaceCode] of Recurring) {
      const account = accountList.get(workspaceCode);
      if (!account) continue;
      if (description === SPOTIFY && month < 2) continue;
      if (month % Math.max(1, Math.round(days / 30)) !== 0) continue;
      const price = description === NETFLIX && month < NETFLIX_ROSE ? NETFLIX_PRICE : amount;
      await add(account, addDays(base, 3), new Decimal(price), description);
    }

    // Transfers to a person with a declared periodicity (the rent). The
    // one-off ones (`dies === null`) are generated separately, once.
    for (const [description, amount, days, workspaceCode] of PERSONAL_TRANSFERS) {
      if (days === null) continue;
      const account = accountList.get(workspaceCode);
      if (!account) continue;
      if (month % Math.max(1, Math.round(days / 30)) !== 0) continue;
      await add(account, addDays(base, 5), new Decimal(amount), description);
    }
  }

  const pardals = accountList.get("pardals");
  const utilityMovements = pardals ? utilityBillsFor(today) : [];
  if (pardals) {
    for (const bill of utilityMovements) {
      await add(pardals, bill.day, bill.amount, bill.description);
    }
    await add(pardals, today, new Decimal("-32.00"), NEW_BILL);
  }

  // The one-off transfers to a person: once only, not every month.
  for (const [description, amount, days, workspaceCode] of PERSONAL_TRANSFERS) {
    if (days !== null) continue;
    const account = accountList.get(workspaceCode);
    if (!account) continue;
    await add(account, addDays(today, -10), new Decimal(amount), description, {
      notes: "Sopar de dissabte amb la Maria",
    });
  }

  for (const [description, amount, workspaceCode, , , daysAgo] of Tagged) {
    const account = accountList.get(workspaceCode);
    if (!account) continue;
    await add(account, addDays(today, -daysAgo), new Decimal(amount), description);
  }

  for (const [workspaceCode, description, amount] of Pending) {
    const account = accountList.get(workspaceCode);
    if (!account) continue;
    await add(account, today, new Decimal(amount), description, { status: "pending" });
  }

  for (const account of accountList.values()) {
    for (const daysAgo of [1, 4, 9]) {
      await add(
        account,
        addDays(today, -daysAgo),
        new Decimal(-12 - daysAgo),
        REVIEW_DESCRIPTION,
      );
    }
  }

  const calella = accountList.get("calella");

  // Money moving from one workspace to another, same amount, same day.
  // `detectTransfers` pairs those: opposite amounts, different accounts,
  // within three days, and the credit may sit in another workspace. Each
  // side then shows on that workspace's Traspassos line. A row that has to
  // stay income uses a different amount.
  if (personal && calella) {
    const day = addDays(today, -20);
    await add(personal, day, new Decimal("-400.00"), "TRASPASO A CALELLA");
    await add(calella, day, new Decimal("400.00"), "TRANSFERENCIA RECIBIDA DE TU");
  }

  // The pair above is classified directly, as whoever reviews the tray would
  // do. Pairing still happens: a category does not stop `detectTransfers`
  // from writing the group.
  const TRANSFERS_BETWEEN_WORKSPACES: [string, string, string][] = [
    ["personal", "TRASPASO A CALELLA", "traspassos-traspas-entre-comptes-propis"],
    ["personal", CONTRIBUTION, "traspassos-traspas-entre-comptes-propis"],
    ["calella", "TRANSFERENCIA RECIBIDA DE TU", "traspassos-traspas-entre-comptes-propis"],
  ];

  // --- Balances ---
  for (const [code, account] of accountList) {
    await db.insert(balances).values({
      accountId: account.id,
      balanceType: "CLBD",
      amount: Balances[code] ?? "0.00",
      currency: "EUR",
      referenceDate: today,
      fetchedAt: new Date(),
    });
  }

  // --- Classification, as if someone had already been through it ---
  //
  // Without this, the demonstration starts with every transaction in the
  // review tray and nothing can be seen: no reports, no breakdown by
  // category. What is done here is what a person would do on the first day,
  // confirming each merchant's category.
  const perSlug = new Map<string, number>();
  for (const category of await db.select().from(categories)) {
    perSlug.set(`${category.ledgerId}:${category.slug}`, category.id);
  }

  const assignments: [string, string][] = [
    ...Expenses.map(([description, , , slug]) => [description, slug] as [string, string]),
    ...Utilities.map(([description, slug]) => [description, slug] as [string, string]),
    ...Recurring.map(([description, , , , slug]) => [description, slug] as [string, string]),
    ...Income.map(([description, , , slug]) => [description, slug] as [string, string]),
    ...Tagged.map(([description, , , slug]) => [description, slug] as [string, string]),
    [PAYROLL, "ingressos-del-treball-nomina"],
    [NEW_BILL, "habitatge-reparacions-i-obres"],
  ];

  for (const account of accountList.values()) {
    for (const [description, slug] of assignments) {
      const [normalized] = normalizeDescription(description, "");
      if (!normalized) continue;

      const categoryId = perSlug.get(`${account.ledgerId}:${slug}`);
      if (categoryId === undefined) continue;

      const [merchant] = await db
        .select()
        .from(merchants)
        .where(
          and(
            eq(merchants.ledgerId, account.ledgerId),
            eq(merchants.normalizedName, normalized),
          ),
        )
        .limit(1);
      if (!merchant) continue;

      await rememberMerchantChoice(merchant, categoryId);
    }
  }

  // The review merchant keeps a default category but is not confirmed, so
  // `classifyPending` files those rows in the tray instead of trusting them.
  for (const account of accountList.values()) {
    const categoryId = perSlug.get(`${account.ledgerId}:${REVIEW_SLUG}`);
    const [normalized] = normalizeDescription(REVIEW_DESCRIPTION, "");
    if (categoryId === undefined || !normalized) continue;
    await db
      .update(merchants)
      .set({ defaultCategoryId: categoryId, categorySource: "user", isConfirmed: false })
      .where(
        and(eq(merchants.ledgerId, account.ledgerId), eq(merchants.normalizedName, normalized)),
      );
  }

  const tagFor = new Map(Tagged.map(([description, , , , tag]) => [description, tag]));
  const taggedRows = await db
    .select({
      id: transactions.id,
      ledgerId: transactions.ledgerId,
      description: transactions.description,
    })
    .from(transactions)
    .where(inArray(transactions.description, [...tagFor.keys()]));
  for (const row of taggedRows) {
    const tag = tagFor.get(row.description);
    if (!tag || row.ledgerId === null) continue;
    await addTag(row.id, row.ledgerId, tag);
  }

  // Transfers to a person have no merchant with a default category: as
  // whoever reviews the tray would really do, they are classified transaction
  // by transaction.
  const directClassification: [string, string, string][] = [
    ...TRANSFERS_BETWEEN_WORKSPACES,
    ...PERSONAL_TRANSFERS.map(
      ([description, , , workspaceCode, slug]) =>
        [workspaceCode, description, slug] as [string, string, string],
    ),
  ];

  for (const [workspaceCode, description, slug] of directClassification) {
    const account = accountList.get(workspaceCode);
    if (!account) continue;

    const categoryId = perSlug.get(`${account.ledgerId}:${slug}`);
    if (categoryId === undefined) continue;

    await db
      .update(transactions)
      .set({
        categoryId: categoryId,
        categorySource: "user",
        categoryConfidence: 1,
        needsReview: false,
      })
      .where(
        and(
          eq(transactions.ledgerId, account.ledgerId),
          eq(transactions.description, description),
        ),
      );
  }

  // --- And now, the same thing the scheduled job would do ---
  let transfers = 0;
  for (const workspace of workspaces) {
    transfers += await detectTransfers(workspace.id);
    await classifyPending(workspace.id);
    await detectRecurring(workspace.id);
    // In the demo we confirm the proposals: the forecast has to work right away.
    const proposals = await db
      .select({
        id: recurringSeries.id,
        cadence: recurringSeries.cadence,
        label: recurringSeries.label,
      })
      .from(recurringSeries)
      .where(
        and(
          eq(recurringSeries.ledgerId, workspace.id),
          eq(recurringSeries.status, "suggested"),
        ),
      );
    for (const proposal of proposals) {
      const tag = proposal.label.toLowerCase();
      const average =
        tag.includes("endesa") ||
        tag.includes("naturgy") ||
        tag.includes("agbar") ||
        tag.includes("aigua") ||
        tag.includes("electric");
      await confirmSeries(proposal.id, {
        cadence: proposal.cadence,
        amountMode: average ? "average" : "exact",
      });
    }
    await checkMissingBills(workspace.id);

    // Comunitat is already confirmed at −45.00. One later debit, well outside
    // the tolerance, is what makes the detector warn that the amount changed.
    if (workspace.code === "calella") {
      const account = accountList.get("calella");
      if (account) {
        await add(account, addDays(today, 4), new Decimal(COMUNITAT_CHANGED), COMUNITAT);
        await classifyPending(workspace.id);
        await detectRecurring(workspace.id);
      }
    }

    await checkOverdrafts(workspace);
  }

  // The IBI comes once a year, too seldom to be detected: somebody typed it in.
  const taxes = pardals && perSlug.get(`${pardals.ledgerId}:habitatge-ibi-i-taxes`);
  if (pardals && taxes !== undefined) {
    await createSeriesManual(pardals.ledgerId, {
      label: "IBI",
      categoryId: taxes,
      cadence: "annual",
      expectedAmount: "-486.00",
      nextExpectedDate: `${addMonths(today.slice(0, 7), 6)}-15`,
    });
  }

  // What somebody would have copied from the electricity bills so far.
  if (pardals) {
    const paid = await db
      .select({ id: transactions.id, day: transactions.bookingDate })
      .from(transactions)
      .where(
        and(
          eq(transactions.ledgerId, pardals.ledgerId),
          eq(transactions.description, ELECTRICITY_BILL),
        ),
      );
    const byDay = new Map(paid.map((row) => [row.day, row.id]));
    for (const { day, description, reading } of utilityMovements) {
      const transactionId = byDay.get(day);
      if (description !== ELECTRICITY_BILL || !reading || transactionId === undefined) continue;
      await db.insert(utilityBills).values({
        transactionId,
        quantity: reading.quantity,
        energyAmount: reading.energy,
      });
    }
  }

  // After the readings, so that the alert says why.
  for (const { id } of workspaces) await checkUtilities(id);

  // A goal with a year behind it, so that Estalvi opens with a book of stamps.
  // Last month's, when it reached the goal, is left for whoever tries it.
  if (personal) {
    const start = `${addMonths(today.slice(0, 7), -11)}-01`;
    await db
      .update(ledgers)
      .set({ savingsEnabled: true })
      .where(eq(ledgers.id, personal.ledgerId));
    await setGoal(personal.ledgerId, "1100.00", start);
    for (const [slug, limit] of [
      ["restauracio", "100.00"],
      ["compres", "150.00"],
    ] as const) {
      const categoryId = perSlug.get(`${personal.ledgerId}:${slug}`);
      if (categoryId !== undefined) {
        await setChallenge(personal.ledgerId, categoryId, limit, start);
      }
    }
    await placeDueStamps(personal.ledgerId, today);
  }

  return {
    state: "fet",
    user: email,
    password,
    transactionList: total,
    accountList: accountList.size,
    transfers,
  };
}
