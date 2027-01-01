/**
 * Joining the copies of one bank account.
 *
 * The bank's uid only lasts as long as its session. While accounts were
 * recognised by it alone, every renewed consent left a whole new set of them
 * next to the old one, each with its own copy of the movements. `consent.ts`
 * no longer does that; this puts back together what was already split.
 *
 * One row stays, the one a person worked on, and it takes the uid the bank
 * answers to now. A movement that is in both copies is left once, with
 * whatever a person had decided on either. One that is only in the copy that
 * goes moves over. Nothing that has a category gets another one.
 *
 * It only runs by hand (`bun run cli ajunta-comptes`), and it says what it
 * would do unless told to do it.
 */

import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  accounts,
  balances,
  bankConnections,
  chatActionItems,
  recurringOccurrences,
  transactions,
  utilityBills,
  type Account,
} from "../db/schema/index.ts";
import { EnableBankingClient } from "../lib/enablebanking/client.ts";
import { contentDedupKey } from "../lib/enablebanking/parsing.ts";
import { maskIban } from "../lib/format.ts";
import { ConflictError } from "../lib/http.ts";
import { Decimal, money, toMoneyString } from "../lib/money.ts";
import { daysBetween } from "../lib/time.ts";
import { boxTheCounters, moveAccountToWorkspace } from "./accounts.ts";
import { moveCovers } from "./covers.ts";
import { PENDING_MATCH_DAYS } from "./import.ts";
import { refreshReportingDate } from "./reporting-date.ts";
import { alreadySyncing } from "./sync.ts";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** What is needed of a movement to join it. Never the bank's whole response. */
const columns = {
  id: transactions.id,
  accountId: transactions.accountId,
  dedupKey: transactions.dedupKey,
  entryReference: transactions.entryReference,
  transactionId: transactions.transactionId,
  status: transactions.status,
  bookingDate: transactions.bookingDate,
  valueDate: transactions.valueDate,
  amount: transactions.amount,
  currency: transactions.currency,
  description: transactions.description,
  counterparty: transactions.counterparty,
  categoryId: transactions.categoryId,
  categorySource: transactions.categorySource,
  categoryConfidence: transactions.categoryConfidence,
  needsReview: transactions.needsReview,
  appliedRuleId: transactions.appliedRuleId,
  reportingDate: transactions.reportingDate,
  reportingDateManual: transactions.reportingDateManual,
  displayDescription: transactions.displayDescription,
  notes: transactions.notes,
  tags: transactions.tags,
  isExcluded: transactions.isExcluded,
  transferGroupId: transactions.transferGroupId,
};

const movementsOf = (accountId: number, connection: Tx | typeof db = db) =>
  connection
    .select(columns)
    .from(transactions)
    .where(eq(transactions.accountId, accountId))
    .orderBy(asc(transactions.bookingDate), asc(transactions.id));

export type Movement = Awaited<ReturnType<typeof movementsOf>>[number];

export interface Match {
  /** The same movement in the copy that stays and in the one that goes. */
  pairs: { stays: Movement; goes: Movement }[];
  /**
   * The bank gave it with no reference, later with one, and a dead copy kept
   * both: `goes` is the one without. Both can be in the same copy.
   */
  echoes: { stays: Movement; goes: Movement }[];
  /** Only in the copy that goes. */
  moves: Movement[];
  /**
   * Booked, only in the dead copy, on a day the live one covers. The bank no
   * longer gives them and nothing says why, so they stay and a person looks.
   */
  doubtful: Movement[];
  /** Pending entries of a dead session that the bank no longer reports. */
  stale: Movement[];
  /**
   * The key left to a movement whose own is now another movement's, by the id
   * of the row that remains. The bank's current list keeps the reference.
   */
  rekeyed: Map<number, string>;
}

/**
 * Which movements of two copies are the same one.
 *
 * By content, one to one, so that two equal purchases of the same day stay two;
 * then by the import's key, for a text or a day the bank corrected; then a
 * pending entry with the booked one it became, as the import does.
 *
 * The key alone is not enough: the bank numbers a day's entries again, and the
 * same reference comes back on another movement. The amount has to agree.
 *
 * `live.since` is the first day the live copy covers. After it the bank's own
 * list says what exists, so what is only in a dead copy is explained by it:
 * the bank books a weekend's purchase again on the working day, with another
 * reference; it leaves the row it first gave without one; or a pending entry
 * will never be settled. The first day itself comes cut short and says nothing.
 */
export function matchMovements(
  stays: Movement[],
  goes: Movement[],
  live: { side: "stays" | "goes"; since: string } | null,
): Match {
  const pairs: Match["pairs"] = [];
  let left = [...stays];
  let right = [...goes];

  const pairUp = (
    same: (a: Movement, b: Movement) => boolean,
    index?: (m: Movement) => string,
  ) => {
    const byIndex = new Map<string, Movement[]>();
    for (const m of left) {
      const key = index?.(m) ?? "";
      byIndex.set(key, [...(byIndex.get(key) ?? []), m]);
    }
    const used = new Set<number>();
    right = right.filter((b) => {
      const a = byIndex.get(index?.(b) ?? "")?.find((m) => !used.has(m.id) && same(m, b));
      if (a === undefined) return true;
      used.add(a.id);
      pairs.push({ stays: a, goes: b });
      return false;
    });
    left = left.filter((m) => !used.has(m.id));
  };

  pairUp(
    () => true,
    (m) => `${m.dedupKey}|${contentDedupKey(m)}`,
  );
  pairUp(() => true, contentDedupKey);
  pairUp(
    () => true,
    (m) => `${m.dedupKey}|${m.amount}`,
  );
  pairUp(
    (a, b) =>
      a.status !== b.status &&
      Math.abs(daysBetween(a.bookingDate, b.bookingDate)) <= PENDING_MATCH_DAYS,
    (m) => m.amount,
  );

  if (live === null) {
    const rekeyed = settleKeys(pairs, left, right, false);
    return { pairs, echoes: [], moves: right, doubtful: [], stale: [], rekeyed };
  }

  const liveGoes = live.side === "goes";
  pairUp(
    (a, b) => {
      const [dead, current] = liveGoes ? [a, b] : [b, a];
      const later = daysBetween(dead.bookingDate, current.bookingDate);
      return dead.bookingDate > live.since && later > 0 && later <= PENDING_MATCH_DAYS;
    },
    (m) => contentDedupKey({ ...m, bookingDate: "" }),
  );

  const dead = liveGoes ? left : right;
  const stale = dead.filter((m) => m.status === "pending" && m.bookingDate >= live.since);
  const alone = dead.filter((m) => m.status === "booked" && m.bookingDate > live.since);
  const echoes: Match["echoes"] = [];
  for (const m of alone) {
    if (m.entryReference) continue;
    const twin = pairs.find((pair) => {
      const other = liveGoes ? pair.stays : pair.goes;
      return (
        other.entryReference !== null &&
        other.bookingDate === m.bookingDate &&
        other.amount === m.amount
      );
    });
    if (twin) echoes.push({ stays: twin.stays, goes: m });
  }

  const gone = new Set([...stale, ...echoes.map((echo) => echo.goes)].map((m) => m.id));
  const moves = right.filter((m) => !gone.has(m.id));
  const remain = left.filter((m) => !gone.has(m.id));
  return {
    pairs,
    echoes,
    moves,
    doubtful: alone.filter((m) => !gone.has(m.id)),
    stale,
    rekeyed: settleKeys(pairs, remain, moves, liveGoes),
  };
}

/**
 * One account cannot hold a key twice. A movement in both copies has the first
 * claim, then the live copy; whoever comes later is told by its content.
 */
function settleKeys(
  pairs: Match["pairs"],
  left: Movement[],
  right: Movement[],
  liveGoes: boolean,
): Match["rekeyed"] {
  const rows = [
    ...pairs.map(({ stays, goes }) => ({
      ...(takesBankFields(stays, goes, liveGoes) ? goes : stays),
      id: stays.id,
    })),
    ...(liveGoes ? [...right, ...left] : [...left, ...right]),
  ];
  const taken = new Set<string>();
  const late = rows.filter((m) => {
    if (taken.has(m.dedupKey)) return true;
    taken.add(m.dedupKey);
    return false;
  });
  const rekeyed: Match["rekeyed"] = new Map();
  for (const m of late) {
    const content = contentDedupKey(m);
    const key = taken.has(content) ? `row:${m.id}` : content;
    taken.add(key);
    rekeyed.set(m.id, key);
  }
  return rekeyed;
}

export interface Group {
  /** Masked. The whole IBAN does not leave the query. */
  iban: string;
  stays: Account;
  /** The ones that go, the live one first. */
  goes: Account[];
  /** The one the bank answers for today. */
  liveId: number;
}

export interface Skipped {
  iban: string;
  ids: number[];
  reason: string;
}

const identity = (account: Account) =>
  account.iban
    ? `${account.iban}|${account.currency}|${account.cashAccountType}`
    : `#${account.id}`;

/** The uids of the connection's session, asked to the bank. */
async function liveUids(connectionId: number): Promise<Set<string> | null> {
  const [connection] = await db
    .select({ session: bankConnections.ebSessionId, status: bankConnections.status })
    .from(bankConnections)
    .where(eq(bankConnections.id, connectionId));
  if (!connection?.session || connection.status !== "active") return null;
  const session = await new EnableBankingClient().getSession(connection.session);
  return new Set(Array.isArray(session.accounts) ? session.accounts.map(String) : []);
}

/** The accounts that are here more than once, and which row of each stays. */
export async function findDuplicates(): Promise<{ groups: Group[]; skipped: Skipped[] }> {
  const all = await db.select().from(accounts).orderBy(asc(accounts.id));
  const worked = new Map(
    (
      await db
        .select({
          id: transactions.accountId,
          n: sql<number>`count(*) filter (where ${transactions.categorySource} = 'user')::int`,
        })
        .from(transactions)
        .groupBy(transactions.accountId)
    ).map((row) => [row.id, row.n]),
  );

  const byIdentity = new Map<string, Account[]>();
  for (const account of all) {
    const key = identity(account);
    byIdentity.set(key, [...(byIdentity.get(key) ?? []), account]);
  }

  const groups: Group[] = [];
  const skipped: Skipped[] = [];
  const sessions = new Map<number, Set<string> | null>();

  for (const rows of byIdentity.values()) {
    if (rows.length < 2) continue;
    const iban = maskIban(rows[0]?.iban ?? "");
    const skip = (reason: string) =>
      skipped.push({ iban, ids: rows.map((row) => row.id), reason });

    const espais = new Set(rows.map((row) => row.ledgerId).filter((id) => id !== null));
    const open = new Set(rows.filter((row) => row.isActive).map((row) => row.connectionId));
    if (rows.some((row) => row.cashAccountType === "CARD")) {
      skip("són targetes, i dues targetes poden compartir l'IBAN del compte");
      continue;
    }
    if (espais.size > 1) {
      skip("les còpies són en espais diferents: posa-les abans al mateix");
      continue;
    }
    if (open.size > 1) {
      skip("hi arriben dues connexions obertes: esborra abans la que sobri");
      continue;
    }

    const [connectionId] = open;
    let live: Account[] = [];
    if (connectionId !== undefined) {
      if (!sessions.has(connectionId)) {
        sessions.set(connectionId, await liveUids(connectionId));
      }
      const uids = sessions.get(connectionId);
      if (uids) {
        live = rows.filter((row) => uids.has(row.ebAccountUid));
        if (live.length !== 1) {
          skip(`el banc en reconeix ${live.length} i n'ha de reconèixer una`);
          continue;
        }
      }
    }
    // With no session to ask, every uid is dead and the newest copy is the
    // one that got furthest.
    const current = live[0] ?? (rows[rows.length - 1] as Account);

    const [stays, ...goes] = rows.toSorted(
      (a, b) =>
        Number(b.ledgerId !== null) - Number(a.ledgerId !== null) ||
        (worked.get(b.id) ?? 0) - (worked.get(a.id) ?? 0) ||
        Number(b.id === current.id) - Number(a.id === current.id) ||
        a.id - b.id,
    ) as [Account, ...Account[]];
    goes.sort(
      (a, b) => Number(b.id === current.id) - Number(a.id === current.id) || b.id - a.id,
    );
    groups.push({ iban, stays, goes, liveId: current.id });
  }
  return { groups, skipped };
}

export interface JoinSummary {
  iban: string;
  staysId: number;
  goesIds: number[];
  liveId: number;
  /** Movements in every copy before, and in the one left after. */
  before: number;
  after: number;
  repeated: number;
  moved: number;
  stale: number;
  /** Kept, and worth a look: see `Match`. */
  doubtful: { day: string; amount: string }[];
  /**
   * What the balance moved between the first and the last snapshot, minus what
   * the movements left in between add up to. Zero when everything is there
   * once. Null with fewer than two snapshots.
   */
  gap: { from: string; to: string; amount: string } | null;
}

/** What joining a group would do. It writes nothing. */
export async function planJoin(group: Group): Promise<JoinSummary> {
  let kept = await movementsOf(group.stays.id);
  const since = await liveSince(group.liveId);
  const summary: JoinSummary = {
    iban: group.iban,
    staysId: group.stays.id,
    goesIds: group.goes.map((account) => account.id),
    liveId: group.liveId,
    before: kept.length,
    after: 0,
    repeated: 0,
    moved: 0,
    stale: 0,
    doubtful: [],
    gap: null,
  };

  for (const account of group.goes) {
    const going = await movementsOf(account.id);
    const match = matchMovements(kept, going, liveSide(group, account.id, since));
    const gone = new Set(
      [...match.stale, ...match.echoes.map((echo) => echo.goes)].map((m) => m.id),
    );
    const settled = new Map(match.pairs.map(({ stays, goes }) => [stays.id, goes]));
    const withKey = (m: Movement): Movement => {
      const key = match.rekeyed.get(m.id);
      return key === undefined ? m : { ...m, dedupKey: key, entryReference: null };
    };
    kept = [
      ...kept
        .filter((m) => !gone.has(m.id))
        .map((m) => {
          const other = settled.get(m.id);
          return other && takesBankFields(m, other, account.id === group.liveId)
            ? { ...other, id: m.id }
            : m;
        }),
      ...match.moves,
    ].map(withKey);
    summary.before += going.length;
    summary.repeated += match.pairs.length + match.echoes.length;
    summary.moved += match.moves.length;
    summary.stale += match.stale.length;
    summary.doubtful.push(
      ...match.doubtful.map((m) => ({ day: m.bookingDate, amount: m.amount })),
    );
  }

  summary.after = kept.length;
  summary.gap = await balanceGap(
    [group.stays, ...group.goes].map((account) => account.id),
    kept,
  );
  return summary;
}

/** What is there now, to be held against what the plan said. */
export async function joinedState(
  accountId: number,
): Promise<Pick<JoinSummary, "after" | "gap">> {
  const kept = await movementsOf(accountId);
  return { after: kept.length, gap: await balanceGap([accountId], kept) };
}

async function balanceGap(ids: number[], kept: Movement[]): Promise<JoinSummary["gap"]> {
  const rows = await db
    .select({
      type: balances.balanceType,
      day: balances.referenceDate,
      amount: balances.amount,
    })
    .from(balances)
    .where(inArray(balances.accountId, ids))
    .orderBy(asc(balances.referenceDate), asc(balances.fetchedAt));
  // One type on both ends: booked and available are different figures.
  const type = ["CLBD", ...rows.map((row) => row.type)].find((candidate) =>
    rows.some((row) => row.type === candidate),
  );
  const same = rows.filter((row) => row.type === type);
  const first = same.findLast((row) => row.day === same[0]?.day);
  const last = same.at(-1);
  if (!first || !last || first.day === last.day) return null;

  const between = kept
    .filter(
      (m) => m.status === "booked" && m.bookingDate > first.day && m.bookingDate <= last.day,
    )
    .reduce((total, m) => total.plus(money(m.amount)), new Decimal(0));
  return {
    from: first.day,
    to: last.day,
    amount: toMoneyString(money(last.amount).minus(money(first.amount)).minus(between)),
  };
}

async function liveSince(accountId: number, connection: Tx | typeof db = db) {
  const [row] = await connection
    .select({ since: sql<string | null>`min(${transactions.bookingDate})::text` })
    .from(transactions)
    .where(eq(transactions.accountId, accountId));
  return row?.since ?? null;
}

const liveSide = (group: Group, goingId: number, since: string | null) =>
  since === null
    ? null
    : ({ side: goingId === group.liveId ? "goes" : "stays", since } as const);

/** The live copy has the last word on what the bank says; a booked one, over a pending one. */
const takesBankFields = (stays: Movement, goes: Movement, goesIsLive: boolean) =>
  stays.status === goes.status ? goesIsLive : goes.status === "booked";

/** Joins one group. Every step can be repeated if the previous run was cut short. */
export async function joinGroup(group: Group): Promise<void> {
  for (const connectionId of new Set(
    [group.stays, ...group.goes].map((account) => account.connectionId),
  )) {
    if (await alreadySyncing(connectionId)) {
      throw new ConflictError("Hi ha una importació en marxa. Espera que acabi");
    }
  }

  const since = await liveSince(group.liveId);
  const transfers = new Set<string>();

  for (const going of group.goes) {
    // 1. What is in both copies is left once.
    await db.transaction(async (tx) => {
      const { pairs, echoes, stale, rekeyed } = matchMovements(
        await movementsOf(group.stays.id, tx),
        await movementsOf(going.id, tx),
        liveSide(group, going.id, since),
      );
      if (stale.length > 0) {
        await tx.delete(transactions).where(
          inArray(
            transactions.id,
            stale.map((m) => m.id),
          ),
        );
      }
      // A reference can go from one row to the next, so all are let go first.
      const goesIsLive = going.id === group.liveId;
      const letGo = [
        ...rekeyed.keys(),
        ...pairs
          .filter(
            ({ stays, goes }) =>
              stays.dedupKey !== goes.dedupKey && takesBankFields(stays, goes, goesIsLive),
          )
          .map(({ stays }) => stays.id),
      ];
      if (letGo.length > 0) {
        await tx
          .update(transactions)
          .set({ dedupKey: sql`'row:' || ${transactions.id}` })
          .where(inArray(transactions.id, letGo));
      }
      for (const { stays, goes } of pairs) await joinMovement(tx, stays, goes, goesIsLive);
      for (const { stays, goes } of echoes) await joinMovement(tx, stays, goes, false);
      for (const [id, dedupKey] of rekeyed) {
        await tx
          .update(transactions)
          .set({ dedupKey, entryReference: null })
          .where(eq(transactions.id, id));
      }

      const joined = [...pairs, ...echoes].flatMap(({ stays, goes }) => [stays, goes]);
      for (const m of [...joined, ...stale]) {
        if (m.transferGroupId) transfers.add(m.transferGroupId);
      }
    });

    // 2. The rest enters the espai the way a moved account does, with its
    // merchants and its classification.
    if (going.ledgerId !== group.stays.ledgerId) {
      await moveAccountToWorkspace(going.id, group.stays.ledgerId);
    }

    // 3. The copy, already without repeated movements, folds into the other.
    await db.transaction((tx) => fold(tx, group.stays.id, going.id, group.liveId));
  }

  if (transfers.size > 0) await clearOrphanTransfers([...transfers]);
}

/** A person's category wins over any other, and any other over none. */
const weight = (m: Movement) =>
  m.categoryId === null ? 0 : m.categorySource === "user" ? 2 : 1;

/** Two rows of the same movement into the first, with what a person decided on either. */
async function joinMovement(
  tx: Tx,
  { id }: Movement,
  goes: Movement,
  goesIsLive: boolean,
): Promise<void> {
  // Read again: an echo joins a row that has just taken in its other copy.
  const [stays] = await tx.select(columns).from(transactions).where(eq(transactions.id, id));
  if (!stays) throw new ConflictError("Els moviments han canviat. Torna-ho a provar");
  const changes: Partial<typeof transactions.$inferInsert> = {};

  if (weight(goes) > weight(stays)) {
    changes.categoryId = goes.categoryId;
    changes.categorySource = goes.categorySource;
    changes.categoryConfidence = goes.categoryConfidence;
    changes.needsReview = goes.needsReview;
    changes.appliedRuleId = goes.appliedRuleId;
    if (!stays.reportingDateManual) changes.reportingDate = goes.reportingDate;
  }
  if (goes.reportingDateManual && !stays.reportingDateManual) {
    changes.reportingDate = goes.reportingDate;
    changes.reportingDateManual = true;
  }
  if (goes.displayDescription && !stays.displayDescription) {
    changes.displayDescription = goes.displayDescription;
  }
  if (goes.notes && !stays.notes.includes(goes.notes)) {
    changes.notes = [stays.notes, goes.notes].filter(Boolean).join("\n");
  }
  if (goes.tags.some((tag) => !stays.tags.includes(tag))) {
    changes.tags = [...new Set([...stays.tags, ...goes.tags])];
  }
  if (goes.isExcluded && !stays.isExcluded) changes.isExcluded = true;
  if (goes.transferGroupId && !stays.transferGroupId) {
    changes.transferGroupId = goes.transferGroupId;
  }

  const refresh = takesBankFields(stays, goes, goesIsLive);
  if (refresh) {
    changes.dedupKey = goes.dedupKey;
    changes.entryReference = goes.entryReference;
    changes.transactionId = goes.transactionId;
    changes.status = goes.status;
    changes.bookingDate = goes.bookingDate;
    changes.valueDate = goes.valueDate;
    changes.description = goes.description;
    changes.counterparty = goes.counterparty;
  }

  // A movement belongs to one series at most.
  const [linked] = await tx
    .select({ id: recurringOccurrences.id })
    .from(recurringOccurrences)
    .where(eq(recurringOccurrences.transactionId, stays.id))
    .limit(1);
  if (!linked) {
    await tx
      .update(recurringOccurrences)
      .set({ transactionId: stays.id })
      .where(eq(recurringOccurrences.transactionId, goes.id));
  }
  // Neither does it have two copies of its bill.
  const [bill] = await tx
    .select({ id: utilityBills.id })
    .from(utilityBills)
    .where(eq(utilityBills.transactionId, stays.id))
    .limit(1);
  if (!bill) {
    await tx
      .update(utilityBills)
      .set({ transactionId: stays.id })
      .where(eq(utilityBills.transactionId, goes.id));
  }
  await moveCovers(tx, goes.id, stays.id);
  await tx
    .update(chatActionItems)
    .set({ transactionId: stays.id })
    .where(eq(chatActionItems.transactionId, goes.id));

  await tx.delete(transactions).where(eq(transactions.id, goes.id));
  if (Object.keys(changes).length > 0) {
    await tx.update(transactions).set(changes).where(eq(transactions.id, stays.id));
  }
  const manual = stays.reportingDateManual || goes.reportingDateManual;
  if (refresh && stays.bookingDate !== goes.bookingDate && !manual) {
    await refreshReportingDate(stays.id, tx);
  }
}

/** Movements, balances and, from the live one, the uid. Then the row goes. */
async function fold(tx: Tx, staysId: number, goesId: number, liveId: number): Promise<void> {
  const rows = await tx
    .select()
    .from(accounts)
    .where(inArray(accounts.id, [staysId, goesId]))
    .for("update");
  const stays = rows.find((row) => row.id === staysId);
  const goes = rows.find((row) => row.id === goesId);
  if (!stays || !goes) throw new ConflictError("Els comptes han canviat. Torna-ho a provar");

  await tx
    .update(transactions)
    .set({ accountId: staysId })
    .where(eq(transactions.accountId, goesId));

  // One balance per type and day: the one the bank gave last.
  await tx.execute(sql`
    insert into balances (account_id, balance_type, amount, currency, reference_date, fetched_at)
    select ${staysId}, balance_type, amount, currency, reference_date, fetched_at
      from balances where account_id = ${goesId}
    on conflict on constraint uq_balance_account_type_date do update
       set amount = excluded.amount, fetched_at = excluded.fetched_at
     where excluded.fetched_at > balances.fetched_at
  `);
  await tx.delete(balances).where(eq(balances.accountId, goesId));

  // The uid is unique, so the copy leaves before the other takes it.
  await tx.delete(accounts).where(eq(accounts.id, goesId));

  const starts = [stays.historyStartDate, goes.historyStartDate].filter(
    (day): day is string => day !== null,
  );
  await tx
    .update(accounts)
    .set({
      historyStartDate: starts.toSorted()[0] ?? null,
      ...(goesId === liveId
        ? {
            connectionId: goes.connectionId,
            ebAccountUid: goes.ebAccountUid,
            isActive: goes.isActive,
            lastBookedDate: goes.lastBookedDate ?? stays.lastBookedDate,
            raw: goes.raw,
          }
        : {}),
    })
    .where(eq(accounts.id, staysId));

  await boxTheCounters(tx, [stays.ledgerId]);
}

/** A pair that lost a leg is not a transfer: the nightly job can pair it again. */
async function clearOrphanTransfers(groups: string[]): Promise<void> {
  const alone = db
    .select({ group: transactions.transferGroupId })
    .from(transactions)
    .where(inArray(transactions.transferGroupId, groups))
    .groupBy(transactions.transferGroupId)
    .having(sql`count(*) < 2`);
  await db
    .update(transactions)
    .set({ transferGroupId: null })
    .where(
      and(
        inArray(transactions.transferGroupId, groups),
        inArray(transactions.transferGroupId, alone),
      ),
    );
}
