/**
 * Alert creation.
 *
 * The deduplication key is the subject, not the period: one workspace's
 * overdraft, one recurring item, one connection. A later run updates that
 * row. Mail goes out when the row is created, when the situation gets worse
 * (an earlier day or a lower amount), and when a dismissed alert gets worse
 * for the first time. A quieter change updates the text and does not mail.
 * A dismissed alert that gets worse a second time stays dismissed.
 *
 * Clearing the condition sets `resolved`. That value fits the existing
 * `varchar(32)` column; nothing is migrated, and rows written with the old
 * period keys are left as they are.
 */

import { eq } from "drizzle-orm";

import { db, type Transactor } from "../db/client.ts";
import { alerts, type Alert, type AlertSeverity, type AlertType } from "../db/schema/index.ts";
import { money } from "../lib/money.ts";

export interface AlertSituation {
  day?: string | null;
  amount?: string | null;
}

export interface AlertNew {
  type: AlertType;
  ledgerId: number | null;
  dedupKey: string;
  title: string;
  body?: string;
  severity?: AlertSeverity;
  payload?: Record<string, unknown>;
  /** Compared with the stored one. An earlier day or a lower amount is worse. */
  situation?: AlertSituation;
}

export interface AlertWrite {
  row: Alert;
  /** The row did not exist before this call. */
  created: boolean;
  /** Mail it: it is new, it got worse, or a dismissed one was reopened once. */
  notify: boolean;
}

interface StoredSituation {
  day: string | null;
  amount: string | null;
}

function incomingSituation(situation: AlertSituation | undefined): StoredSituation {
  return {
    day: situation?.day ?? null,
    amount: situation?.amount ?? null,
  };
}

function storedSituation(payload: Record<string, unknown>): StoredSituation {
  const raw = payload.situation;
  if (raw === null || typeof raw !== "object") return { day: null, amount: null };
  const record = raw as Record<string, unknown>;
  return {
    day: typeof record.day === "string" ? record.day : null,
    amount: typeof record.amount === "string" ? record.amount : null,
  };
}

function sameSituation(left: StoredSituation, right: StoredSituation): boolean {
  if (left.day !== right.day) return false;
  if (left.amount === null || right.amount === null) return left.amount === right.amount;
  return money(left.amount).eq(money(right.amount));
}

function isWorse(previous: StoredSituation, next: StoredSituation): boolean {
  if (next.day !== null && previous.day !== null && next.day < previous.day) return true;
  if (
    next.amount !== null &&
    previous.amount !== null &&
    money(next.amount).lt(money(previous.amount))
  ) {
    return true;
  }
  return false;
}

function historyOf(payload: Record<string, unknown>): Record<string, unknown>[] {
  const raw = payload.history;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null,
  );
}

function wasReopened(payload: Record<string, unknown>): boolean {
  return payload.reopenedOnce === true;
}

function snapshot(row: Alert): Record<string, unknown> {
  const situation = storedSituation(row.payload);
  return {
    title: row.title,
    body: row.body,
    severity: row.severity,
    status: row.status,
    day: situation.day,
    amount: situation.amount,
    at: new Date().toISOString(),
  };
}

/**
 * Inserts the alert, or updates the row that already has this key.
 *
 * Returns `null` only when the insert itself fails. A dismissed alert that
 * does not reopen still returns the existing row, with `notify: false`.
 */
export async function createAlert(
  alert: AlertNew,
  connection: Transactor = db,
): Promise<AlertWrite | null> {
  const key = alert.dedupKey.slice(0, 200);
  const title = alert.title.slice(0, 250);
  const body = alert.body ?? "";
  const severity = alert.severity ?? "warning";
  const situation = incomingSituation(alert.situation);
  const details = alert.payload ?? {};

  const [existing] = await connection
    .select()
    .from(alerts)
    .where(eq(alerts.dedupKey, key))
    .limit(1);

  if (!existing) {
    const [createdOne] = await connection
      .insert(alerts)
      .values({
        ledgerId: alert.ledgerId,
        type: alert.type,
        severity,
        status: "new",
        dedupKey: key,
        title,
        body,
        payload: { ...details, situation, history: [], reopenedOnce: false },
        notifiedAt: null,
      })
      .returning();
    if (!createdOne) return null;
    return { row: createdOne, created: true, notify: true };
  }

  const previous = storedSituation(existing.payload);
  const changed =
    existing.title !== title ||
    existing.body !== body ||
    existing.severity !== severity ||
    !sameSituation(previous, situation);
  const worse = isWorse(previous, situation);

  if (existing.status === "dismissed") {
    if (!(worse && !wasReopened(existing.payload))) {
      return { row: existing, created: false, notify: false };
    }

    const [row] = await connection
      .update(alerts)
      .set({
        title,
        body,
        severity,
        status: "new",
        notifiedAt: null,
        payload: {
          ...details,
          situation,
          history: [...historyOf(existing.payload), snapshot(existing)],
          reopenedOnce: true,
        },
      })
      .where(eq(alerts.id, existing.id))
      .returning();
    if (!row) return null;
    return { row, created: false, notify: true };
  }

  // A resolved row is a finished episode. The same subject coming back is a
  // new one, so it mails even when the numbers match the old ones.
  if (!changed && existing.status !== "resolved") {
    return { row: existing, created: false, notify: false };
  }

  const notify = existing.status === "resolved" || worse;
  const [row] = await connection
    .update(alerts)
    .set({
      title,
      body,
      severity,
      status: notify ? "new" : existing.status,
      ...(notify ? { notifiedAt: null } : {}),
      payload: {
        ...details,
        situation,
        history: [...historyOf(existing.payload), snapshot(existing)],
        reopenedOnce: existing.status === "resolved" ? false : wasReopened(existing.payload),
      },
    })
    .where(eq(alerts.id, existing.id))
    .returning();
  if (!row) return null;
  return { row, created: false, notify };
}

/**
 * Whether somebody asked this alert to wait and the day has not come yet.
 *
 * Once it has, the alert is back in the list. `notifiedAt` stays as it was:
 * what was mailed is not mailed again because somebody waited.
 */
export async function stillWaiting(
  dedupKey: string,
  today: string,
  connection: Transactor = db,
): Promise<boolean> {
  const [existing] = await connection
    .select()
    .from(alerts)
    .where(eq(alerts.dedupKey, dedupKey.slice(0, 200)))
    .limit(1);
  const until = existing?.payload.wait_until;
  if (existing?.status !== "dismissed" || typeof until !== "string") return false;
  if (until > today) return true;

  const { wait_until: _, ...payload } = existing.payload;
  await connection
    .update(alerts)
    .set({ status: "new", payload })
    .where(eq(alerts.id, existing.id));
  return false;
}

/** The condition is gone. The row stays, so its history stays, and no mail goes out. */
export async function resolveAlert(
  dedupKey: string,
  connection: Transactor = db,
): Promise<void> {
  const [existing] = await connection
    .select()
    .from(alerts)
    .where(eq(alerts.dedupKey, dedupKey.slice(0, 200)))
    .limit(1);
  if (!existing || existing.status === "resolved") return;

  await connection
    .update(alerts)
    .set({
      status: "resolved",
      payload: {
        ...existing.payload,
        history: [...historyOf(existing.payload), snapshot(existing)],
      },
    })
    .where(eq(alerts.id, existing.id));
}
