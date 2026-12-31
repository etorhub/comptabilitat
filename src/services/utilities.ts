/**
 * Subministraments: the bills that change with what is consumed.
 *
 * A utility is a category, and its bills are the movements filed under it. The
 * rules, without the database, are in `utility-rules.ts`.
 */

import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  merchants,
  transactions,
  utilities,
  utilityBills,
  type Category,
  type UtilityUnit,
} from "../db/schema/index.ts";
import { AppError, NotFoundError } from "../lib/http.ts";
import { money, type MoneyString } from "../lib/money.ts";
import { addDays } from "../lib/time.ts";
import { categoryInWorkspace, listCategories } from "./categories.ts";
import { countableTransactions } from "./filters.ts";
import { merchantLabelOrNull } from "./merchant-label.ts";
import { effectiveReportingDate } from "./reporting-date.ts";
import { SLUG_ELECTRICITY, SLUG_GAS, SLUG_WATER } from "./slugs.ts";
import {
  cadence,
  coming,
  doubtful,
  ENOUGH_BILLS,
  expectedOf,
  hasSpiked,
  margin,
  reasons,
  shiftMonths,
  yearBefore,
  yearTotal,
  type Bill,
  type Coming,
  type Doubt,
  type Expectation,
  type Reasons,
  type YearTotal,
} from "./utility-rules.ts";

/** Followed on their own, with the unit their bills come in. */
const USUAL: Record<string, UtilityUnit> = {
  [SLUG_ELECTRICITY]: "kWh",
  [SLUG_GAS]: "kWh",
  [SLUG_WATER]: "m³",
};
const DEFAULT_ALERT_PCT = 25;
/** Two years to compare, and one more to judge the first of them. */
const HISTORY_MONTHS = 36;
const SHOWN_MONTHS = 24;
const HORIZON_DAYS = 90;

export interface UtilityView {
  categoryId: number;
  slug: string;
  name: string;
  unit: UtilityUnit | null;
  alertPct: number;
  /** Months between bills. */
  every: number;
  /** Oldest first. */
  bills: Bill[];
  /** Who charged the last one. Empty when the bank did not say. */
  company: string;
  last: LastBill | null;
  year: YearTotal;
  /** The next 90 days. */
  coming: Coming[];
  /** How wrong the forecast has been: 0.08 is 8 %. */
  margin: number;
}

export interface LastBill {
  bill: Bill;
  before: Bill | null;
  expected: Expectation | null;
  hasSpiked: boolean;
  reasons: Reasons | null;
}

type BillRow = Bill & { company: string | null };

async function billsByCategory(
  ledgerId: number,
  categoryIds: number[],
  today: string,
): Promise<Map<number, BillRow[]>> {
  if (categoryIds.length === 0) return new Map();
  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      id: transactions.id,
      day: sql<string>`${effectiveReportingDate}::text`,
      amount: sql<string>`(-${transactions.amount})::text`,
      quantity: utilityBills.quantity,
      energy: utilityBills.energyAmount,
      isOneOff: sql<boolean>`coalesce(${utilityBills.isOneOff}, false)`,
      company: merchantLabelOrNull,
    })
    .from(transactions)
    .leftJoin(utilityBills, eq(utilityBills.transactionId, transactions.id))
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .where(
      and(
        countableTransactions({ workspaces: ledgerId, onlyExpenses: true }),
        inArray(transactions.categoryId, categoryIds),
        gte(effectiveReportingDate, shiftMonths(today, -HISTORY_MONTHS)),
      ),
    )
    .orderBy(asc(effectiveReportingDate), asc(transactions.id));

  const found = new Map<number, BillRow[]>();
  for (const { categoryId, ...row } of rows) {
    if (categoryId === null) continue;
    const bills = found.get(categoryId);
    if (bills) bills.push(row);
    else found.set(categoryId, [row]);
  }
  return found;
}

function lastBill(bills: Bill[], every: number, alertPct: number): LastBill | null {
  const bill = bills.at(-1);
  if (!bill) return null;
  const guess = expectedOf(bills, bill, every);
  const before = yearBefore(bills.slice(0, -1), bill.day, every);
  return {
    bill,
    before,
    expected: guess,
    hasSpiked: hasSpiked(bill, guess, alertPct),
    reasons: before ? reasons(bill, before) : null,
  };
}

/** Every utility the workspace follows, in the order of its categories. */
export async function followedUtilities(
  ledgerId: number,
  today: string,
): Promise<UtilityView[]> {
  const [plan, decided] = await Promise.all([
    listCategories(ledgerId),
    db.select().from(utilities).where(eq(utilities.ledgerId, ledgerId)),
  ]);
  const choices = new Map(decided.map((row) => [row.categoryId, row]));
  const candidates = plan.filter(({ id, slug }) => choices.get(id)?.isActive ?? slug in USUAL);
  const found = await billsByCategory(
    ledgerId,
    candidates.map(({ id }) => id),
    today,
  );

  return candidates.flatMap((category): UtilityView[] => {
    const bills = found.get(category.id) ?? [];
    const choice = choices.get(category.id);
    // Nobody asked for it, so it waits until there is something to look at.
    if (!choice && bills.length < ENOUGH_BILLS) return [];
    const every = cadence(bills);
    const alertPct = choice?.alertPct ?? DEFAULT_ALERT_PCT;
    return [
      {
        categoryId: category.id,
        slug: category.slug,
        name: category.name,
        unit: choice ? choice.unit : (USUAL[category.slug] ?? null),
        alertPct,
        every,
        bills,
        company: bills.at(-1)?.company ?? "",
        last: lastBill(bills, every, alertPct),
        year: yearTotal(bills, today, every),
        coming: coming(bills, today, addDays(today, HORIZON_DAYS)),
        margin: margin(bills, every),
      },
    ];
  });
}

/** One of the followed utilities, or 404. */
export async function followedUtility(
  ledgerId: number,
  categoryId: number,
  today: string,
): Promise<UtilityView> {
  const all = await followedUtilities(ledgerId, today);
  const found = all.find((utility) => utility.categoryId === categoryId);
  if (!found) throw new NotFoundError("Aquest subministrament no existeix");
  return found;
}

// --- What is followed ------------------------------------------------------

/** The spending categories that are not followed yet, for the form. */
export async function followable(
  ledgerId: number,
  followed: UtilityView[],
): Promise<{ value: number; text: string }[]> {
  const plan = await listCategories(ledgerId);
  const names = new Map(plan.map(({ id, name }) => [id, name]));
  const parents = new Set(plan.map(({ parentId }) => parentId));
  const taken = new Set(followed.map(({ categoryId }) => categoryId));
  // One with subcategories has few movements of its own, and no history.
  return plan
    .filter(({ id, kind }) => kind === "expense" && !parents.has(id) && !taken.has(id))
    .map(({ id, parentId, name }) => ({
      value: id,
      text: parentId === null ? name : `${names.get(parentId) ?? ""} › ${name}`,
    }))
    .toSorted((a, b) => a.text.localeCompare(b.text, "ca"));
}

async function decide(
  category: Category,
  choice: { unit?: UtilityUnit | null; alertPct?: number; isActive?: boolean },
): Promise<void> {
  await db
    .insert(utilities)
    .values({
      ledgerId: category.ledgerId,
      categoryId: category.id,
      unit: USUAL[category.slug] ?? null,
      ...choice,
    })
    .onConflictDoUpdate({
      target: [utilities.ledgerId, utilities.categoryId],
      set: { ...choice, updatedAt: new Date() },
    });
}

export async function follow(
  ledgerId: number,
  categoryId: number,
  unit: UtilityUnit | null,
): Promise<void> {
  const category = await categoryInWorkspace(categoryId, ledgerId);
  if (category.kind !== "expense") {
    throw new AppError("Només es poden seguir categories de despesa", 422);
  }
  await decide(category, { unit, isActive: true });
}

/** What was typed on its bills stays, for when somebody follows it again. */
export async function unfollow(ledgerId: number, categoryId: number): Promise<void> {
  await decide(await categoryInWorkspace(categoryId, ledgerId), { isActive: false });
}

export async function setAlertPct(
  ledgerId: number,
  categoryId: number,
  alertPct: number,
): Promise<void> {
  await decide(await categoryInWorkspace(categoryId, ledgerId), { alertPct });
}

/** The bills shown and typed in: two years, newest first. */
export function shownBills(utility: UtilityView, today: string): Bill[] {
  const from = shiftMonths(today, -SHOWN_MONTHS);
  return utility.bills.filter((bill) => bill.day > from).toReversed();
}

// --- Bills -----------------------------------------------------------------

/** A bill of this utility, or 404. */
export function billOf(utility: UtilityView, id: number): Bill {
  const bill = utility.bills.find((row) => row.id === id);
  if (!bill) throw new NotFoundError("Aquesta factura no existeix");
  return bill;
}

export interface Reading {
  quantity: string | null;
  energy: MoneyString | null;
}

export type ReadingResult =
  | { state: "saved"; bill: Bill }
  /** Not saved: it waits for the person to say that it is right. */
  | { state: "doubt"; bill: Bill; doubt: Doubt };

/** Saves what somebody copied from a bill. An empty box deletes what it had. */
export async function saveReading(
  utility: UtilityView,
  billId: number,
  reading: Reading,
  confirmed: boolean,
): Promise<ReadingResult> {
  const bill = billOf(utility, billId);
  if (utility.unit === null) throw new NotFoundError("Aquesta factura no porta consum");

  const { quantity, energy } = reading;
  const isNew = quantity !== null && !money(quantity).eq(money(bill.quantity));
  if (isNew && !confirmed) {
    const doubt = doubtful(utility.bills, bill, quantity, utility.every);
    if (doubt) return { state: "doubt", bill: { ...bill, ...reading }, doubt };
  }

  await db
    .insert(utilityBills)
    .values({ transactionId: bill.id, quantity, energyAmount: energy })
    .onConflictDoUpdate({
      target: utilityBills.transactionId,
      set: { quantity, energyAmount: energy, updatedAt: new Date() },
    });
  return { state: "saved", bill: { ...bill, ...reading } };
}

export async function setOneOff(
  utility: UtilityView,
  billId: number,
  isOneOff: boolean,
): Promise<void> {
  const { id } = billOf(utility, billId);
  await db
    .insert(utilityBills)
    .values({ transactionId: id, isOneOff })
    .onConflictDoUpdate({
      target: utilityBills.transactionId,
      set: { isOneOff, updatedAt: new Date() },
    });
}
