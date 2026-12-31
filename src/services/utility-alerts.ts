/**
 * The alert of a bill that shot up, and the words that say it.
 *
 * There is one row per utility. Each bill that shoots up is a new episode, so
 * dismissing one says nothing about the next. Nothing here sends mail: the
 * severity is `warning`, and the digest picks the row up.
 */

import { and, eq, inArray } from "drizzle-orm";

import { db } from "../db/client.ts";
import { alerts, type Alert } from "../db/schema/index.ts";
import { balance, percentChange, quantity, rounded, theMonth } from "../lib/format.ts";
import { ConflictError } from "../lib/http.ts";
import { money, toMoneyString } from "../lib/money.ts";
import { todayLocal } from "../lib/time.ts";
import { createAlert, resolveAlert } from "./alerts.ts";
import {
  billOf,
  followedUtilities,
  followedUtility,
  setOneOff,
  type LastBill,
  type UtilityView,
} from "./utilities.ts";
import { hasStopped, unitPrice } from "./utility-rules.ts";

const keyOf = (categoryId: number) => `utility-spike:${categoryId}`;

/** «d'electricitat», «de gas». */
export function ofUtility(name: string): string {
  const lower = name.toLocaleLowerCase("ca");
  return /^h?[aeiouàèéíòóú]/.test(lower) ? `d'${lower}` : `de ${lower}`;
}

/** «Has consumit 93 kWh més que fa un any i el kWh és un 11 % més car.» */
function spikeReason({ unit }: UtilityView, { bill, before }: LastBill): string {
  if (!before || unit === null || bill.quantity === null || before.quantity === null) return "";
  const gap = money(bill.quantity).minus(before.quantity);
  const consumed = gap.isZero()
    ? "Has consumit el mateix que fa un any"
    : `Has consumit ${quantity(gap.abs())} ${unit} ${gap.isNegative() ? "menys" : "més"} que fa un any`;
  const [now, old] = [unitPrice(bill), unitPrice(before)];
  const moved = now && old && !old.isZero() ? now.dividedBy(old).minus(1).toNumber() : 0;
  if (Math.abs(moved) < 0.01) return `${consumed}.`;
  return `${consumed} i el ${unit} és un ${percentChange(Math.abs(moved)).replace("+", "")} més ${moved > 0 ? "car" : "barat"}.`;
}

/** What Subministraments, Avisos and the mail say. Null when nothing shot up. */
export function spikeWords(utility: UtilityView): { title: string; body: string } | null {
  const { last, name } = utility;
  if (!last?.hasSpiked || !last.expected) return null;
  const season = last.expected.basis === "average" ? "" : ", per l'època de l'any,";
  const text = `Són ${balance(last.bill.amount)} i${season} n'esperàvem uns ${rounded(last.expected.amount)}.`;
  return {
    title: `La factura ${ofUtility(name)} ${theMonth(last.bill.day, "del")} s'ha disparat`,
    body: `${text} ${spikeReason(utility, last)}`.trim(),
  };
}

async function waitingSpikes(ledgerId: number): Promise<Alert[]> {
  return db
    .select()
    .from(alerts)
    .where(
      and(
        eq(alerts.ledgerId, ledgerId),
        eq(alerts.type, "utility_spike"),
        inArray(alerts.status, ["new", "read", "dismissed"]),
      ),
    );
}

/**
 * Leaves the alerts of an espai as its last bills say. A normal bill, a
 * one-off or a utility nobody follows resolves the one it had.
 */
export async function checkUtilities(ledgerId: number, today = todayLocal()): Promise<number> {
  const [utilities, waiting] = await Promise.all([
    followedUtilities(ledgerId, today),
    waitingSpikes(ledgerId),
  ]);
  const byKey = new Map(waiting.map((alert) => [alert.dedupKey, alert]));
  let created = 0;

  for (const utility of utilities) {
    const { categoryId, last, bills, every } = utility;
    const words = spikeWords(utility);
    // A bill from long ago is not news.
    if (!words || !last?.expected || hasStopped(bills, today, every)) continue;

    const key = keyOf(categoryId);
    const existing = byKey.get(key);
    byKey.delete(key);
    if (existing && existing.payload.transaction_id !== last.bill.id) await resolveAlert(key);
    const written = await createAlert({
      type: "utility_spike",
      ledgerId,
      dedupKey: key,
      ...words,
      severity: "warning",
      // Negative, as a movement: a bigger bill is a worse situation.
      situation: { amount: toMoneyString(money(last.bill.amount).negated()) },
      payload: {
        category_id: categoryId,
        transaction_id: last.bill.id,
        expected_amount: last.expected.amount,
      },
    });
    if (written?.notify) created += 1;
  }

  for (const key of byKey.keys()) await resolveAlert(key);
  return created;
}

/** The utility an alert is about, for its link. */
export function utilityOfAlert(alert: Alert): number | null {
  const id = alert.payload.category_id;
  return alert.type === "utility_spike" && typeof id === "number" ? id : null;
}

/** "És puntual", from Avisos: the bill stops counting and the alert is over. */
export async function spikeIsOneOff(alert: Alert, ledgerId: number): Promise<void> {
  const categoryId = utilityOfAlert(alert);
  const billId = alert.payload.transaction_id;
  const waiting = alert.status === "new" || alert.status === "read";
  if (!waiting || categoryId === null || typeof billId !== "number") {
    throw new ConflictError("Aquest avís ja no espera cap resposta");
  }
  const utility = await followedUtility(ledgerId, categoryId, todayLocal());
  await setOneOff(utility, billOf(utility, billId).id, true);
  await checkUtilities(ledgerId);
}
