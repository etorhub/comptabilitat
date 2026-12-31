/**
 * The analysis job: recurring series, missing bills, utilities that shot up, the
 * overdraft forecast and the savings stamps nobody put.
 */

import { eq } from "drizzle-orm";

import { db } from "../../db/client.ts";
import { ledgers } from "../../db/schema/index.ts";
import { todayLocal } from "../../lib/time.ts";
import { checkOverdrafts } from "../../services/forecast.ts";
import {
  checkMissingBills,
  detectRecurring,
  summaryRecurring,
} from "../../services/recurring.ts";
import { placeDueStamps } from "../../services/savings.ts";
import { checkUtilities } from "../../services/utility-alerts.ts";

export async function analysisJob(): Promise<string> {
  const lines: string[] = [];

  for (const workspace of await db.select().from(ledgers).where(eq(ledgers.isActive, true))) {
    const recurring = await detectRecurring(workspace.id);
    const spikes = await checkUtilities(workspace.id);
    const missing = await checkMissingBills(workspace.id);
    const overdrafts = await checkOverdrafts(workspace);
    const stamps = workspace.savingsEnabled
      ? await placeDueStamps(workspace.id, todayLocal())
      : 0;
    lines.push(
      `${workspace.name}: ${summaryRecurring(recurring)}, ${missing} rebuts que falten, ${spikes} factures disparades, ${overdrafts} avisos de descobert, ${stamps} segells d'estalvi`,
    );
  }

  return lines.join("\n") || "no hi ha cap espai actiu";
}
