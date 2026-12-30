/**
 * Deleting bank connections.
 *
 * Deleting the row would take its accounts, their movements and their
 * balances with it: every foreign key down there cascades. So a connection
 * that has accounts is **closed**, not deleted: the bank's session ends, the
 * accounts stop being active and everything imported stays in its espai. Only
 * one that never got an account, an authorization left halfway, has its row
 * removed.
 *
 * There is no column for it. Closed is `revoked` with no active account.
 */

import { and, desc, eq, exists, inArray, ne, or, sql } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  accounts,
  bankConnections,
  recurringOccurrences,
  recurringSeries,
  transactions,
  type BankConnection,
} from "../db/schema/index.ts";
import { EnableBankingClient } from "../lib/enablebanking/client.ts";
import { ConflictError, NotFoundError } from "../lib/http.ts";
import { resolveAlert } from "./alerts.ts";
import { alreadySyncing } from "./sync.ts";

const hasActiveAccount = exists(
  db
    .select({ one: sql`1` })
    .from(accounts)
    .where(and(eq(accounts.connectionId, bankConnections.id), eq(accounts.isActive, true))),
);

/** Every connection but the closed ones. */
export async function openConnections(): Promise<BankConnection[]> {
  return db
    .select()
    .from(bankConnections)
    .where(or(ne(bankConnections.status, "revoked"), hasActiveAccount))
    .orderBy(desc(bankConnections.createdAt));
}

export interface ConnectionToDelete {
  id: number;
  aspspName: string;
  accounts: number;
  movements: number;
}

/** What deleting these would touch. A missing or closed one is a 404. */
export async function connectionsToDelete(ids: number[]): Promise<ConnectionToDelete[]> {
  const wanted = new Set(ids);
  const found = (await openConnections()).filter((connection) => wanted.has(connection.id));
  if (found.length === 0 || found.length !== wanted.size) {
    throw new NotFoundError("Aquesta connexió no existeix");
  }

  const counts = await db
    .select({
      connectionId: accounts.connectionId,
      accounts: sql<number>`count(distinct ${accounts.id})::int`,
      movements: sql<number>`count(${transactions.id})::int`,
    })
    .from(accounts)
    .leftJoin(transactions, eq(transactions.accountId, accounts.id))
    .where(inArray(accounts.connectionId, [...wanted]))
    .groupBy(accounts.connectionId);

  return found.map(({ id, aspspName }) => {
    const count = counts.find((row) => row.connectionId === id);
    return {
      id,
      aspspName,
      accounts: count?.accounts ?? 0,
      movements: count?.movements ?? 0,
    };
  });
}

/**
 * Deletes one connection or several, all or none.
 *
 * The bank is told afterwards, and only as a courtesy: the consent is already
 * unusable from here, and a bank that does not answer must not keep the
 * connection alive.
 */
export async function deleteConnections(ids: number[]): Promise<ConnectionToDelete[]> {
  const targets = await connectionsToDelete(ids);
  for (const target of targets) {
    if (await alreadySyncing(target.id)) {
      throw new ConflictError(
        `${target.aspspName} s'està important ara mateix. Espera que acabi i torna-ho a provar`,
      );
    }
  }

  const sessions = await db.transaction(async (tx) => {
    const open: string[] = [];
    for (const { id } of targets) {
      const [row] = await tx
        .select({ session: bankConnections.ebSessionId })
        .from(bankConnections)
        .where(eq(bankConnections.id, id))
        .for("update");
      if (row?.session) open.push(row.session);

      const closed = await tx
        .update(accounts)
        .set({ isActive: false })
        .where(eq(accounts.connectionId, id))
        .returning({ id: accounts.id });

      if (closed.length === 0) {
        await tx.delete(bankConnections).where(eq(bankConnections.id, id));
      } else {
        await tx
          .update(bankConnections)
          .set({ status: "revoked", ebSessionId: null, ebAuthState: null, lastError: "" })
          .where(eq(bankConnections.id, id));
      }

      for (const alert of ["consent-expiring", "consent-expired", "sync-failed"]) {
        await resolveAlert(`${alert}:${id}`, tx);
      }
    }
    return open;
  });

  for (const session of sessions) {
    try {
      await new EnableBankingClient().deleteSession(session);
    } catch (error) {
      const kind = error instanceof Error ? error.name : "error";
      console.warn(`[bancs] el banc no ha confirmat el tancament del consentiment (${kind})`);
    }
  }

  return targets;
}

/**
 * Series whose last movement came in through a closed account.
 *
 * Nothing will ever arrive there again and its balance no longer counts, so
 * they are neither awaited nor subtracted from what is left.
 */
export async function seriesOfClosedAccounts(ledgerId: number): Promise<Set<number>> {
  const rows = await db
    .selectDistinctOn([recurringOccurrences.seriesId], {
      seriesId: recurringOccurrences.seriesId,
      isActive: accounts.isActive,
    })
    .from(recurringOccurrences)
    .innerJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
    .innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(recurringSeries.ledgerId, ledgerId))
    .orderBy(
      recurringOccurrences.seriesId,
      desc(transactions.bookingDate),
      desc(transactions.id),
    );
  return new Set(rows.filter((row) => !row.isActive).map((row) => row.seriesId));
}
