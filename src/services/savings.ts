/**
 * Estalvi: what stays in a workspace each month, and the goal set for it.
 *
 * What a month saved is income minus expenses, plus or minus what crossed to
 * or from another workspace. Two things make it differ from Informes, which
 * says how much on the page: Informes leaves every transfer out, and it counts
 * an investment as spending. Moving money between accounts of the same
 * workspace changes nothing in either.
 *
 * The month a movement belongs to is the one Informes gives it.
 */

import { and, asc, eq, gte, isNull, lte, or, sql, type SQL } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  categories,
  savingsChallenges,
  savingsGoals,
  savingsStamps,
  transactions,
  type SavingsChallenge,
  type SavingsGoal,
  type SavingsStamp,
} from "../db/schema/index.ts";
import { AppError, ConflictError, NotFoundError } from "../lib/http.ts";
import { Decimal, money, toMoneyString, ZERO, type MoneyString } from "../lib/money.ts";
import { addDays, addMonths, daysBetween } from "../lib/time.ts";
import { categoryInWorkspace } from "./categories.ts";
import { eventsExpected, HIGH_DAILY_SPEND } from "./forecast.ts";
import { autoReportingDate, effectiveReportingDate } from "./reporting-date.ts";
import { isFixedExpense, otherWorkspace, variableSpendRate } from "./reports.ts";
import {
  average,
  inForce,
  isClosed,
  MAX_CHALLENGES,
  project,
  standings,
  startingPoints,
  suggestions,
  type MonthStanding,
  type Projection,
  type StartingPoint,
  type Suggestion,
  type UsualSpend,
} from "./savings-rules.ts";
import { SLUG_INVESTMENT } from "./slugs.ts";

const isInvestment = sql`exists (
  select 1 from categories as inversio
  where inversio.id = ${transactions.categoryId} and inversio.slug = ${SLUG_INVESTMENT}
)`;
const isOwn = sql`${transactions.transferGroupId} is null`;
/** Counts as income or as spending here. */
const isPlain = sql`(${isOwn} and not ${isInvestment})`;

const monthOf = sql<string>`substring(${effectiveReportingDate}::text, 1, 7)`;
const lastDay = (month: string) => addDays(`${addMonths(month, 1)}-01`, -1);

/** What `countableTransactions` takes, plus the transfers with another workspace. */
function savingRows(ledgerId: number, from: string, to: string): SQL | undefined {
  return and(
    eq(transactions.ledgerId, ledgerId),
    eq(transactions.status, "booked"),
    eq(transactions.isExcluded, false),
    or(isNull(transactions.transferGroupId), otherWorkspace),
    gte(effectiveReportingDate, from),
    lte(effectiveReportingDate, to),
  );
}

export interface MonthSaving {
  month: string;
  income: MoneyString;
  /** Positive. */
  fixed: MoneyString;
  /** Positive. */
  variable: MoneyString;
  /** With other workspaces, signed. */
  transfers: MoneyString;
  /** Put into an investment, minus what came back from one. */
  invested: MoneyString;
  saved: MoneyString;
}

const EMPTY_MONTH = {
  income: "0.00",
  fixed: "0.00",
  variable: "0.00",
  transfers: "0.00",
  invested: "0.00",
  saved: "0.00",
};

/** Income minus expenses as Informes counts them. */
export function informesSaving(month: MonthSaving): MoneyString {
  return toMoneyString(
    money(month.saved).minus(money(month.transfers)).minus(money(month.invested)),
  );
}

/** The sum of an amount over the rows that meet a condition. */
const total = (when: SQL, amount: SQL) =>
  sql<string>`coalesce(sum(case when ${when} then ${amount} else 0 end), 0)`;

/** Only the months with some movement. */
async function monthlySavings(
  ledgerId: number,
  fromMonth: string,
  to: string,
): Promise<Map<string, MonthSaving>> {
  const inflow = sql`${transactions.amount}`;
  const outflow = sql`-${transactions.amount}`;
  const spent = sql`${isPlain} and ${transactions.amount} < 0`;

  const rows = await db
    .select({
      month: monthOf,
      income: total(sql`${isPlain} and ${transactions.amount} > 0`, inflow),
      fixed: total(sql`${spent} and ${isFixedExpense}`, outflow),
      variable: total(sql`${spent} and not ${isFixedExpense}`, outflow),
      transfers: total(sql`not (${isOwn})`, inflow),
      invested: total(sql`${isOwn} and ${isInvestment}`, outflow),
    })
    .from(transactions)
    .where(savingRows(ledgerId, `${fromMonth}-01`, to))
    .groupBy(monthOf);

  return new Map(
    rows.map((row) => [
      row.month,
      {
        month: row.month,
        income: toMoneyString(row.income),
        fixed: toMoneyString(row.fixed),
        variable: toMoneyString(row.variable),
        transfers: toMoneyString(row.transfers),
        invested: toMoneyString(row.invested),
        saved: toMoneyString(
          money(row.income).minus(row.fixed).minus(row.variable).plus(row.transfers),
        ),
      },
    ]),
  );
}

export interface DayPoint {
  day: string;
  /** Saved since the first of the month. */
  real: MoneyString | null;
  expected: MoneyString | null;
  low: MoneyString | null;
  high: MoneyString | null;
}

interface CategorySpend {
  month: string;
  categoryId: number;
  name: string;
  color: string;
  fixed: Decimal;
  amount: Decimal;
}

/** Spending by top-level category and month. What has no category is left out. */
async function spendByCategory(
  ledgerId: number,
  fromMonth: string,
  to: string,
): Promise<CategorySpend[]> {
  const groupId = sql<number>`coalesce(pare.id, ${categories.id})`;
  const groupName = sql<string>`coalesce(pare.name, ${categories.name})`;
  const groupColor = sql<string>`coalesce(pare.color, ${categories.color})`;
  const rows = await db
    .select({
      month: monthOf,
      categoryId: groupId,
      name: groupName,
      color: groupColor,
      fixed: sql<string>`coalesce(sum(case when ${isFixedExpense} then -${transactions.amount} else 0 end), 0)`,
      amount: sql<string>`sum(-${transactions.amount})`,
    })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(sql`categories as pare`, sql`pare.id = ${categories.parentId}`)
    .where(
      and(
        savingRows(ledgerId, `${fromMonth}-01`, to),
        isPlain,
        sql`${transactions.amount} < 0`,
      ),
    )
    .groupBy(monthOf, groupId, groupName, groupColor);
  return rows.map((row) => ({ ...row, fixed: money(row.fixed), amount: money(row.amount) }));
}

/** The mean of each category over some complete months; a month without it is a zero. */
function usualSpend(spend: CategorySpend[], months: string[]): UsualSpend[] {
  if (months.length === 0) return [];
  const inMonths = spend.filter((row) => months.includes(row.month));
  return [...Map.groupBy(inMonths, (row) => row.categoryId).entries()].map(
    ([categoryId, rows]) => {
      const amount = rows.reduce((acc, row) => acc.plus(row.amount), ZERO);
      const fixed = rows.reduce((acc, row) => acc.plus(row.fixed), ZERO);
      return {
        categoryId,
        name: rows[0]?.name ?? "",
        color: rows[0]?.color ?? "",
        usual: toMoneyString(amount.dividedBy(months.length)),
        fixedShare: amount.isZero() ? 0 : fixed.dividedBy(amount).toNumber(),
      };
    },
  );
}

export interface ChallengeView {
  categoryId: number;
  name: string;
  color: string;
  limit: MoneyString;
  spent: MoneyString;
  /** Under the limit. Only final once the month closes. */
  met: boolean;
}

type ChallengeRow = Pick<SavingsChallenge, "categoryId" | "month" | "limit"> & {
  name: string;
  color: string;
};

async function challengeRows(ledgerId: number): Promise<ChallengeRow[]> {
  return db
    .select({
      categoryId: savingsChallenges.categoryId,
      month: savingsChallenges.month,
      limit: savingsChallenges.limit,
      name: categories.name,
      color: categories.color,
    })
    .from(savingsChallenges)
    .innerJoin(categories, eq(categories.id, savingsChallenges.categoryId))
    .where(eq(savingsChallenges.ledgerId, ledgerId))
    .orderBy(asc(savingsChallenges.id));
}

function challengesOf(
  rows: ChallengeRow[],
  spend: CategorySpend[],
  month: string,
): ChallengeView[] {
  return [...Map.groupBy(rows, (row) => row.categoryId).values()].flatMap((own) => {
    const row = inForce(own, month);
    if (!row || row.limit === null) return [];
    const spent =
      spend.find((part) => part.month === month && part.categoryId === row.categoryId)
        ?.amount ?? ZERO;
    return [
      {
        categoryId: row.categoryId,
        name: row.name,
        color: row.color,
        limit: row.limit,
        spent: toMoneyString(spent),
        met: spent.lt(money(row.limit)),
      },
    ];
  });
}

/** Every month from the first to the last, both included. */
function monthsBetween(first: string, last: string): string[] {
  const months: string[] = [];
  for (let month = first; month <= last; month = addMonths(month, 1)) months.push(month);
  return months;
}

export interface GoalMonth {
  month: string;
  goal: MoneyString;
  saved: MoneyString;
  challengesMet: number;
  stamped: boolean;
  /** Null while the month is still open. */
  standing: MonthStanding | null;
}

/** Everything the pages read, loaded once. */
async function load(ledgerId: number, today: string) {
  const current = today.slice(0, 7);
  const [goals, stamps, challenges] = await Promise.all([
    db
      .select()
      .from(savingsGoals)
      .where(eq(savingsGoals.ledgerId, ledgerId))
      .orderBy(asc(savingsGoals.month)),
    db.select().from(savingsStamps).where(eq(savingsStamps.ledgerId, ledgerId)),
    challengeRows(ledgerId),
  ]);
  const firstGoal = goals[0]?.month ?? null;
  // A year before the first goal: a closed month is compared with the twelve
  // that came before it.
  const from = addMonths(firstGoal ?? current, -12);
  const [savings, spend] = await Promise.all([
    monthlySavings(ledgerId, from, today),
    spendByCategory(ledgerId, from, today),
  ]);
  const saving = (month: string): MonthSaving =>
    savings.get(month) ?? { month, ...EMPTY_MONTH };

  return {
    current,
    today,
    goals,
    months: goalMonths({ goals, stamps, challenges, spend, saving, today }),
    challenges,
    spend,
    saving,
    /** The complete months before one, up to twelve, from the first with movements. */
    history(before: string): MonthSaving[] {
      const [oldest] = [...savings.keys()].toSorted();
      if (oldest === undefined) return [];
      const start = addMonths(before, -12);
      return monthsBetween(oldest > start ? oldest : start, addMonths(before, -1)).map(saving);
    },
  };
}

type Loaded = Awaited<ReturnType<typeof load>>;

function goalMonths(data: {
  goals: SavingsGoal[];
  stamps: SavingsStamp[];
  challenges: ChallengeRow[];
  spend: CategorySpend[];
  saving: (month: string) => MonthSaving;
  today: string;
}): GoalMonth[] {
  const first = data.goals[0]?.month;
  if (first === undefined) return [];

  const months = monthsBetween(first, data.today.slice(0, 7)).map((month) => {
    const stamp = data.stamps.find((row) => row.month === month);
    return {
      month,
      goal: stamp?.goal ?? inForce(data.goals, month)?.amount ?? "0.00",
      saved: stamp?.saved ?? data.saving(month).saved,
      challengesMet:
        stamp?.challengesMet ??
        challengesOf(data.challenges, data.spend, month).filter((row) => row.met).length,
      stamped: stamp !== undefined,
    };
  });
  const byMonth = standings(
    months
      .filter(({ month }) => isClosed(month, data.today))
      .map((row) => ({
        month: row.month,
        achieved: row.stamped || money(row.saved).gte(money(row.goal)),
      })),
  );
  return months.map((row) => ({ ...row, standing: byMonth.get(row.month) ?? null }));
}

/** A closed month that reached its goal and has no stamp yet. */
const awaitsStamp = (row: GoalMonth) => row.standing?.state === "achieved" && !row.stamped;

export interface GoalChoice {
  /** The month a new goal starts on. */
  startsOn: string;
  /** The goal in force. */
  current: MoneyString | null;
  history: MonthSaving[];
  average: MoneyString;
  /** The same mean, as Informes counts it. */
  informesAverage: MoneyString;
  points: StartingPoint[];
}

function choiceOf(data: Loaded): GoalChoice {
  const history = data.history(data.current);
  const mean = average(history.map((row) => row.saved));
  return {
    startsOn: data.current,
    current: inForce(data.goals, data.current)?.amount ?? null,
    history,
    average: mean,
    informesAverage: average(history.map(informesSaving)),
    points: startingPoints(mean),
  };
}

export async function goalChoice(ledgerId: number, today: string): Promise<GoalChoice> {
  return choiceOf(await load(ledgerId, today));
}

export interface Difference {
  name: string;
  color: string | null;
  amount: MoneyString;
  usual: MoneyString;
  /** What it did to the saving: negative when it took from it. */
  effect: MoneyString;
  kind: "category" | "income" | "transfers";
}

/** What was not as usual in a month, the worst for the saving first. */
function differences(data: Loaded, month: string): Difference[] {
  const history = data.history(month);
  if (history.length === 0) return [];
  const usual = usualSpend(
    data.spend,
    history.map((row) => row.month),
  );
  const now = data.spend.filter((row) => row.month === month);
  const saving = data.saving(month);

  const spending: Difference[] = [
    ...new Set([...usual, ...now].map((row) => row.categoryId)),
  ].map((id) => {
    const before = usual.find((row) => row.categoryId === id);
    const current = now.find((row) => row.categoryId === id);
    const amount = current?.amount ?? ZERO;
    return {
      kind: "category",
      name: current?.name ?? before?.name ?? "",
      color: current?.color ?? before?.color ?? null,
      amount: toMoneyString(amount),
      usual: before?.usual ?? "0.00",
      effect: toMoneyString(money(before?.usual).minus(amount)),
    };
  });
  const signed = (kind: "income" | "transfers", name: string): Difference => {
    const mean = average(history.map((row) => row[kind]));
    return {
      kind,
      name,
      color: null,
      amount: saving[kind],
      usual: mean,
      effect: toMoneyString(money(saving[kind]).minus(money(mean))),
    };
  };

  return [
    ...spending,
    signed("income", "Ingressos"),
    signed("transfers", "Traspassos amb altres espais"),
  ]
    .filter((row) => money(row.effect).abs().gte(1))
    .toSorted((a, b) => money(a.effect).comparedTo(money(b.effect)));
}

export interface SavingsBook {
  year: string;
  /** January to December. Null: no goal then, or still to come. */
  months: { month: string; goalMonth: GoalMonth | null }[];
  stamps: number;
  /** Saved over the closed months. */
  saved: MoneyString;
  /** How many months of usual spending that would pay for. */
  covers: number;
}

function bookOf(data: Loaded, year: string): SavingsBook {
  const own = data.months.filter((row) => row.month.startsWith(year));
  const closed = own.filter((row) => row.standing !== null);
  const saved = closed.reduce((acc, row) => acc.plus(money(row.saved)), ZERO);
  const monthly = money(
    average(
      data
        .history(data.current)
        .map((row) => toMoneyString(money(row.fixed).plus(money(row.variable)))),
    ),
  );
  return {
    year,
    months: monthsBetween(`${year}-01`, `${year}-12`).map((month) => ({
      month,
      goalMonth: own.find((row) => row.month === month) ?? null,
    })),
    stamps: own.filter((row) => row.stamped).length,
    saved: toMoneyString(saved),
    covers:
      monthly.isZero() || saved.isNegative() ? 0 : saved.dividedBy(monthly).floor().toNumber(),
  };
}

export interface ChallengeBoard {
  month: string;
  today: string;
  challenges: ChallengeView[];
  /** One at a time. Null when there is nothing to propose or no room for it. */
  suggestion: Suggestion | null;
  /** Position of the suggestion after this one, back to the first at the end. */
  next: number | null;
}

function boardOf(data: Loaded, position: number): ChallengeBoard {
  const challenges = challengesOf(data.challenges, data.spend, data.current);
  const ideas =
    challenges.length >= MAX_CHALLENGES
      ? []
      : suggestions(
          usualSpend(
            data.spend,
            data.history(data.current).map((row) => row.month),
          ),
          challenges.map((row) => row.categoryId),
        );
  const index = ideas.length === 0 ? 0 : position % ideas.length;
  return {
    month: data.current,
    today: data.today,
    challenges,
    suggestion: ideas[index] ?? null,
    next: ideas.length > 1 ? (index + 1) % ideas.length : null,
  };
}

export async function challengeBoard(
  ledgerId: number,
  today: string,
  position = 0,
): Promise<ChallengeBoard> {
  return boardOf(await load(ledgerId, today), position);
}

interface GoalPage {
  goalMonth: GoalMonth;
  saving: MonthSaving;
  previous: string | null;
  next: string | null;
  book: SavingsBook;
}

export interface OpenMonth extends GoalPage {
  kind: "open";
  /** Null on the last days before a finished month closes. */
  projection: Projection | null;
  daily: MoneyString;
  upcoming: MoneyString;
  daysLeft: number;
  previousGoal: MoneyString | null;
  /** The last closed month's. */
  standing: MonthStanding | null;
  /** The month that spent this year's joker. */
  jokerSpent: string | null;
  points: DayPoint[];
  board: ChallengeBoard | null;
  /** The latest month whose stamp is waiting. */
  pendingStamp: string | null;
}

export interface ClosedMonth extends GoalPage {
  kind: "closed";
  standing: MonthStanding;
  challenges: ChallengeView[];
  differences: Difference[];
  /** What comes next: the open month's goal and challenges. */
  upNext: { month: string; goal: MoneyString; challenges: ChallengeView[] };
  /** Mean of the last three closed months. */
  recentAverage: MoneyString;
}

export type SavingsView = { kind: "none"; choice: GoalChoice } | OpenMonth | ClosedMonth;

async function dailyPoints(
  ledgerId: number,
  month: string,
  today: string,
  upcoming: { day: string; amount: MoneyString }[],
  daily: MoneyString,
): Promise<DayPoint[]> {
  const day = sql<string>`${effectiveReportingDate}::text`;
  const rows = await db
    .select({ day, amount: sql<string>`sum(${transactions.amount})` })
    .from(transactions)
    .where(
      and(savingRows(ledgerId, `${month}-01`, today), sql`not (${isOwn} and ${isInvestment})`),
    )
    .groupBy(day);
  const byDay = new Map(rows.map((row) => [row.day, money(row.amount)]));
  const high = Decimal.max(money(HIGH_DAILY_SPEND), money(daily));

  const points: DayPoint[] = [];
  let real = ZERO;
  let expected = ZERO;
  let low = ZERO;
  let top = ZERO;
  for (let date = `${month}-01`; date <= lastDay(month); date = addDays(date, 1)) {
    if (date <= today) real = real.plus(byDay.get(date) ?? ZERO);
    if (date === today) expected = low = top = real;
    if (date >= today) {
      const due = upcoming
        .filter((event) => event.day === date)
        .reduce((acc, event) => acc.plus(money(event.amount)), ZERO);
      const spends = date > today;
      expected = expected.plus(due).minus(spends ? money(daily) : ZERO);
      low = low.plus(due).minus(spends ? high : ZERO);
      top = top.plus(due);
    }
    points.push({
      day: date,
      real: date <= today ? toMoneyString(real) : null,
      expected: date >= today ? toMoneyString(expected) : null,
      low: date >= today ? toMoneyString(low) : null,
      high: date >= today ? toMoneyString(top) : null,
    });
  }
  return points;
}

/** Confirmed bills and income that will count in this month, from today on. */
async function upcomingEvents(ledgerId: number, month: string, today: string) {
  const events = await eventsExpected(ledgerId, lastDay(month), today);
  return events.filter(
    (event) =>
      event.categorySlug !== SLUG_INVESTMENT &&
      // A salary due on the last days already belongs to the next month.
      autoReportingDate(event.day, event.categorySlug) === null,
  );
}

async function openMonth(ledgerId: number, data: Loaded, page: GoalPage): Promise<OpenMonth> {
  const { month } = page.goalMonth;
  const { today } = data;
  const running = month === data.current;
  const closed = data.months.filter((row) => row.standing !== null);
  const base = {
    ...page,
    kind: "open" as const,
    previousGoal: data.months.find((row) => row.month === addMonths(month, -1))?.goal ?? null,
    standing: closed.at(-1)?.standing ?? null,
    jokerSpent:
      closed.find(
        (row) => row.month.startsWith(month.slice(0, 4)) && row.standing?.state === "joker",
      )?.month ?? null,
    pendingStamp: data.months.findLast(awaitsStamp)?.month ?? null,
  };
  if (!running) {
    return {
      ...base,
      projection: null,
      daily: "0.00",
      upcoming: "0.00",
      daysLeft: 0,
      points: [],
      board: null,
    };
  }

  const [events, { daily }] = await Promise.all([
    upcomingEvents(ledgerId, month, today),
    variableSpendRate([ledgerId], today, sql`not ${isInvestment}`),
  ]);
  const upcoming = toMoneyString(
    events.reduce((acc, event) => acc.plus(money(event.amount)), ZERO),
  );
  const daysLeft = daysBetween(today, lastDay(month));
  return {
    ...base,
    projection: project({
      saved: page.goalMonth.saved,
      goal: page.goalMonth.goal,
      upcoming,
      daily,
      daysLeft,
    }),
    daily,
    upcoming,
    daysLeft,
    points: await dailyPoints(ledgerId, month, today, events, daily),
    board: boardOf(data, 0),
  };
}

function closedMonth(data: Loaded, page: GoalPage, standing: MonthStanding): ClosedMonth {
  const { month } = page.goalMonth;
  const recent = data.months.filter((row) => row.standing !== null && row.month <= month);
  return {
    ...page,
    kind: "closed",
    standing,
    challenges: challengesOf(data.challenges, data.spend, month),
    differences: differences(data, month),
    upNext: {
      month: data.current,
      goal: inForce(data.goals, data.current)?.amount ?? "0.00",
      challenges: challengesOf(data.challenges, data.spend, data.current),
    },
    recentAverage: average(recent.slice(-3).map((row) => row.saved)),
  };
}

/** The page of a month. One outside the months with a goal shows the open one. */
export async function savingsView(
  ledgerId: number,
  today: string,
  asked?: string,
): Promise<SavingsView> {
  const data = await load(ledgerId, today);
  const goalMonth =
    data.months.find((row) => row.month === asked) ??
    data.months.find((row) => row.month === data.current);
  if (!goalMonth) return { kind: "none", choice: choiceOf(data) };

  const { month, standing } = goalMonth;
  const has = (other: string) =>
    data.months.some((row) => row.month === other) ? other : null;
  const page: GoalPage = {
    goalMonth,
    saving: data.saving(month),
    previous: has(addMonths(month, -1)),
    next: has(addMonths(month, 1)),
    book: bookOf(data, month.slice(0, 4)),
  };
  return standing === null
    ? openMonth(ledgerId, data, page)
    : closedMonth(data, page, standing);
}

// --- Changes ---------------------------------------------------------------

/** From the open month on. The closed ones keep the goal they had. */
export async function setGoal(
  ledgerId: number,
  amount: MoneyString,
  today: string,
): Promise<void> {
  await db
    .insert(savingsGoals)
    .values({ ledgerId, month: today.slice(0, 7), amount })
    .onConflictDoUpdate({
      target: [savingsGoals.ledgerId, savingsGoals.month],
      set: { amount, updatedAt: new Date() },
    });
}

async function writeChallenge(
  ledgerId: number,
  categoryId: number,
  limit: MoneyString | null,
  month: string,
): Promise<void> {
  await db
    .insert(savingsChallenges)
    .values({ ledgerId, categoryId, month, limit })
    .onConflictDoUpdate({
      target: [
        savingsChallenges.ledgerId,
        savingsChallenges.month,
        savingsChallenges.categoryId,
      ],
      set: { limit, updatedAt: new Date() },
    });
}

/** Adds a challenge from the open month on, or changes the limit of one there is. */
export async function setChallenge(
  ledgerId: number,
  categoryId: number,
  limit: MoneyString,
  today: string,
): Promise<void> {
  const category = await categoryInWorkspace(categoryId, ledgerId);
  if (category.kind !== "expense" || category.parentId !== null) {
    throw new AppError("Un repte ha de ser d'una categoria principal de despesa", 422);
  }
  const month = today.slice(0, 7);
  const active = challengesOf(await challengeRows(ledgerId), [], month);
  const others = active.filter((row) => row.categoryId !== categoryId);
  if (others.length >= MAX_CHALLENGES) {
    throw new ConflictError(
      `Ja hi ha ${MAX_CHALLENGES} reptes`,
      "Treu-ne un abans d'afegir-ne.",
    );
  }
  await writeChallenge(ledgerId, categoryId, limit, month);
}

export async function removeChallenge(
  ledgerId: number,
  categoryId: number,
  today: string,
): Promise<void> {
  const month = today.slice(0, 7);
  const active = challengesOf(await challengeRows(ledgerId), [], month);
  if (!active.some((row) => row.categoryId === categoryId)) {
    throw new NotFoundError("Aquest repte no existeix");
  }
  await writeChallenge(ledgerId, categoryId, null, month);
}

async function insertStamps(ledgerId: number, months: GoalMonth[]): Promise<number> {
  if (months.length === 0) return 0;
  const placed = await db
    .insert(savingsStamps)
    .values(
      months.map(({ month, goal, saved, challengesMet }) => ({
        ledgerId,
        month,
        goal,
        saved,
        challengesMet,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: savingsStamps.id });
  return placed.length;
}

/** Puts the stamp of a closed month. Asking twice is not an error. */
export async function placeStamp(
  ledgerId: number,
  month: string,
  today: string,
): Promise<void> {
  const row = (await load(ledgerId, today)).months.find((other) => other.month === month);
  if (row?.stamped) return;
  if (!row || !awaitsStamp(row)) {
    throw new ConflictError("Aquest mes no té cap segell per posar");
  }
  await insertStamps(ledgerId, [row]);
}

/**
 * The stamps nobody put. A month has the whole of the next one to be stamped
 * by hand; after that the nightly job does it, so that a later change to an
 * old movement cannot take it away. Returns how many it put.
 */
export async function placeDueStamps(ledgerId: number, today: string): Promise<number> {
  const { months, current } = await load(ledgerId, today);
  const due = addMonths(current, -2);
  return insertStamps(
    ledgerId,
    months.filter((row) => row.month <= due && awaitsStamp(row)),
  );
}
