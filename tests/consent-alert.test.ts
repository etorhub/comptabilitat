/**
 * When the consent alert opens, and when it mails again.
 */

import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import { alerts, bankConnections } from "../src/db/schema/index.ts";
import { checkConsents } from "../src/services/consent.ts";
import { addDays } from "../src/lib/time.ts";

let id = 0;

beforeEach(async () => {
  await db.delete(alerts);
  await db.delete(bankConnections);
  const [row] = await db
    .insert(bankConnections)
    .values({
      name: "Prova",
      aspspName: "Santander",
      aspspCountry: "ES",
      psuType: "personal",
      status: "active",
      lastError: "",
    })
    .returning();
  id = row?.id ?? 0;
});

const LAST_DAY = "2027-03-31";

/** The alert after a night with this many days left; then its mail is taken as sent. */
async function night(daysLeft: number, lastDay = LAST_DAY) {
  await db
    .update(bankConnections)
    .set({ validUntil: new Date(`${lastDay}T12:00:00Z`) })
    .where(eq(bankConnections.id, id));
  await checkConsents(addDays(lastDay, -daysLeft));
  const [alert] = await db.select().from(alerts);
  await db.update(alerts).set({ notifiedAt: new Date() });
  return (
    alert && { status: alert.status, mails: alert.notifiedAt === null, title: alert.title }
  );
}

test("it opens at fifteen days, not at sixteen", async () => {
  expect(await night(16)).toBeUndefined();
  const alert = await night(15);
  expect(alert).toMatchObject({ status: "new", mails: true });
  expect(alert?.title).toContain("15 dies");
});

test("it mails once a step, also when a night was skipped", async () => {
  const mailed: number[] = [];
  for (const days of [15, 14, 10, 8, 6, 5, 4, 3, 2, 1, 0]) {
    if ((await night(days))?.mails) mailed.push(days);
  }
  // Day 7 had no run, so its mail goes out on day 6.
  expect(mailed).toEqual([15, 6, 3, 1]);
});

test("renewing the consent resolves it", async () => {
  await night(5);
  expect(await night(90, "2027-06-29")).toMatchObject({ status: "resolved" });
});
