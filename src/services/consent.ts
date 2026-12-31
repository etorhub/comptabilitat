/**
 * The life cycle of the bank's consent.
 *
 * Under PSD2, reading an account requires the person to give the bank
 * permission, and that permission **expires every 90 days**: there is no way
 * around it, all that can be done is to warn in time and ask for it again.
 *
 * This has nothing to do with importing transactions —see `import.ts`—, and
 * it is the only part called from a route and not from a scheduled job.
 */

import { and, eq, notInArray, or } from "drizzle-orm";

import { db } from "../db/client.ts";
import {
  accounts,
  bankConnections,
  type Account,
  type BankConnection,
} from "../db/schema/index.ts";
import { config, ebRedirectUrl } from "../lib/config.ts";
import { EnableBankingClient } from "../lib/enablebanking/client.ts";
import { parseAccount, type AccountAnalyzed } from "../lib/enablebanking/parsing.ts";
import { daysBetween, todayLocal } from "../lib/time.ts";
import { createAlert, resolveAlert } from "./alerts.ts";
import { openConnections } from "./connections.ts";
import { NotFoundError } from "../lib/http.ts";

// --- Authorization -----------------------------------------------------------

function randomState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64url");
}

/**
 * Starts the authorization and returns the bank's URL.
 *
 * If a connection is passed, this is a consent renewal: the connection is kept
 * (and therefore its accounts, the workspace they are assigned to and all the
 * history) and only its session is renewed.
 */
export async function beginAuthorization(options: {
  aspspName?: string;
  aspspCountry?: string;
  psuType?: string;
  connectionId?: number | null;
  userId: number;
}): Promise<{ authorizationUrl: string; connectionId: number }> {
  const aspspName = options.aspspName || config.ebDefaultAspspName;
  const aspspCountry = options.aspspCountry || config.ebDefaultAspspCountry;
  const psuType = options.psuType || "personal";
  const state = randomState();

  let connection: BankConnection | undefined;

  if (options.connectionId != null) {
    connection = (await openConnections()).find((row) => row.id === options.connectionId);
    // A deleted one does not come back by renewing it, nor as a new one.
    if (!connection) throw new NotFoundError("Aquesta connexió no existeix");
  }

  if (connection) {
    await db
      .update(bankConnections)
      .set({ ebAuthState: state })
      .where(eq(bankConnections.id, connection.id));
  } else {
    const [created] = await db
      .insert(bankConnections)
      .values({
        name: aspspName,
        aspspName,
        aspspCountry,
        psuType,
        ebSessionId: null,
        ebAuthState: state,
        status: "pending",
        validUntil: null,
        lastSyncAt: null,
        lastError: "",
        createdById: options.userId,
      })
      .returning();
    connection = created;
  }

  if (!connection) throw new Error("No s'ha pogut crear la connexió");

  const client = new EnableBankingClient();
  const response = await client.startAuthorization({
    aspspName,
    aspspCountry,
    redirectUrl: ebRedirectUrl,
    state: state,
    psuType,
  });

  const url = response.url ?? response.authorization_url;
  if (!url) throw new Error("El banc no ha tornat cap adreça d'autorització");

  return { authorizationUrl: url, connectionId: connection.id };
}

/**
 * The stored account this one is, if it is here already.
 *
 * The bank's uid only lasts as long as its session, so a renewed consent, or
 * a bank deleted and connected again, can bring the same account under
 * another one. Then the IBAN, the currency and the type say it. An account
 * another open connection feeds is not taken from it.
 *
 * Several candidates are copies left by renewals from when only the uid was
 * looked at. Inserting one more would never end, so the one with an espai is
 * taken. Only when the bank itself sends two that look the same (two cards of
 * one account) do several candidates say nothing.
 */
async function storedAccount(
  data: AccountAnalyzed,
  connectionId: number,
  taken: Set<number>,
  repeatedInSession: boolean,
): Promise<Account | undefined> {
  const [byUid] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.ebAccountUid, data.ebAccountUid))
    .limit(1);
  if (byUid || !data.iban) return byUid;

  const rows = await db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.iban, data.iban),
        eq(accounts.currency, data.currency),
        eq(accounts.cashAccountType, data.cashAccountType),
        or(eq(accounts.connectionId, connectionId), eq(accounts.isActive, false)),
      ),
    );
  const candidates = rows.filter((row) => !taken.has(row.id));
  if (repeatedInSession) return candidates.length === 1 ? candidates[0] : undefined;
  return candidates.toSorted(
    (a, b) =>
      Number(b.ledgerId !== null) - Number(a.ledgerId !== null) ||
      Number(b.isActive) - Number(a.isActive) ||
      b.id - a.id,
  )[0];
}

const identity = (data: AccountAnalyzed) =>
  `${data.iban}|${data.currency}|${data.cashAccountType}`;

/**
 * Closes the authorization with the code the bank returns.
 *
 * An account that is already here is updated, not inserted, so renewing the
 * consent, or connecting a deleted bank again, **keeps the assigned workspace
 * and the history**.
 *
 * One of this connection's that the new session does not bring is closed: its
 * uid died with the old session, and asking for it can only fail. It keeps its
 * espai and its history, and comes back if the bank shares it again.
 */
export async function finishAuthorization(
  code: string,
  state: string,
): Promise<BankConnection> {
  const [connection] = await db
    .select()
    .from(bankConnections)
    .where(eq(bankConnections.ebAuthState, state))
    .limit(1);

  if (!connection) throw new Error("Estat d'autorització desconegut");

  const client = new EnableBankingClient();
  const session = await client.createSession(code);

  const validUntil = session.access?.valid_until ? new Date(session.access.valid_until) : null;

  const [updated] = await db
    .update(bankConnections)
    .set({
      ebSessionId: session.session_id ?? null,
      // The state is single-use.
      ebAuthState: null,
      status: "active",
      validUntil,
      lastError: "",
    })
    .where(eq(bankConnections.id, connection.id))
    .returning();

  const taken = new Set<number>();
  const shared = (session.accounts ?? []).map(parseAccount).filter((data) => data.ebAccountUid);
  for (const data of shared) {
    const repeated = shared.filter((other) => identity(other) === identity(data)).length > 1;
    const ja = await storedAccount(data, connection.id, taken, repeated);

    if (ja) {
      taken.add(ja.id);
      // `ledgerId` is not touched: the assigned workspace is kept.
      await db
        .update(accounts)
        .set({
          connectionId: connection.id,
          ebAccountUid: data.ebAccountUid,
          name: data.name || ja.name,
          product: data.product,
          iban: data.iban || ja.iban,
          currency: data.currency,
          cashAccountType: data.cashAccountType,
          usage: data.usage,
          isActive: true,
          raw: data.raw,
        })
        .where(eq(accounts.id, ja.id));
    } else {
      const [created] = await db
        .insert(accounts)
        .values({
          connectionId: connection.id,
          ledgerId: null,
          ebAccountUid: data.ebAccountUid,
          name: data.name,
          product: data.product,
          iban: data.iban,
          currency: data.currency,
          cashAccountType: data.cashAccountType,
          usage: data.usage,
          isActive: true,
          historyStartDate: null,
          lastBookedDate: null,
          raw: data.raw,
        })
        .returning({ id: accounts.id });
      if (created) taken.add(created.id);
    }
  }

  // A session with no accounts at all is a bank having a bad day, not a person
  // who stopped sharing every one of them.
  if (taken.size > 0) {
    await db
      .update(accounts)
      .set({ isActive: false })
      .where(
        and(eq(accounts.connectionId, connection.id), notInArray(accounts.id, [...taken])),
      );
  }

  return updated ?? connection;
}

/** Days before the end when the alert opens, or gets worse. Smallest first. */
const CONSENT_STEPS = [1, 3, 7, 15];

/**
 * Warns about consents about to expire and marks the ones that already have.
 *
 * Under PSD2 they expire every 90 days and there is no way around it: all
 * that can be done is to warn in time. The alert opens at 15 days and gets
 * worse, which is what mails it again, at 7, 3 and 1. A night the job did not
 * run does not skip a step.
 */
export async function checkConsents(today = todayLocal()): Promise<number> {
  let created = 0;

  const connections = await db
    .select()
    .from(bankConnections)
    .where(eq(bankConnections.status, "active"));

  for (const connection of connections) {
    if (connection.validUntil === null) continue;

    const days = daysBetween(today, connection.validUntil.toISOString().slice(0, 10));

    const expiringKey = `consent-expiring:${connection.id}`;

    if (days < 0) {
      await db
        .update(bankConnections)
        .set({ status: "expired" })
        .where(eq(bankConnections.id, connection.id));
      await resolveAlert(expiringKey);
      continue;
    }

    const step = CONSENT_STEPS.find((limit) => days <= limit);
    if (step === undefined) {
      await resolveAlert(expiringKey);
      continue;
    }

    const written = await createAlert({
      type: "consent_expiring",
      ledgerId: null,
      dedupKey: expiringKey,
      title:
        days === 0
          ? `${connection.aspspName}: el consentiment caduca avui`
          : `${connection.aspspName}: el consentiment caduca en ${days} ${days === 1 ? "dia" : "dies"}`,
      body: "Cal tornar a autoritzar el banc des de Connexions abans que caduqui, o la importació s'aturarà.",
      severity: days <= 1 ? "critical" : "warning",
      situation: {
        day: connection.validUntil.toISOString().slice(0, 10),
        // The step and not the day: a new day alone must not mail again.
        amount: String(step),
      },
      payload: { connection_id: connection.id, days_left: days },
    });
    if (written?.created) created += 1;
  }

  return created;
}
