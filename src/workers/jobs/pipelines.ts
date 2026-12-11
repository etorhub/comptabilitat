/**
 * The scheduler's composite passes.
 *
 * They live apart from `scheduler.ts` because that file starts the cron when
 * imported: the UI and the CLI must not touch it. Order matters: there is no
 * point classifying before importing, nor analysing recurring series before
 * classifying.
 *
 * Each step goes through `runStep` when it runs inside `runJob`, so the
 * history shows the pass and its children.
 */

import { runStep } from "../../services/job-runs.ts";
import { analysisJob } from "./analyze.ts";
import { classificationJob } from "./classify.ts";
import { maintenanceJob } from "./maintenance.ts";
import { alertsJob } from "./notify.ts";
import { syncJob } from "./sync.ts";

/** Import, classify and analyse, in that order. */
export async function dailyPass(): Promise<string> {
  const parts: string[] = [];
  parts.push(await runStep("sync", () => syncJob()));
  parts.push(await runStep("classify", classificationJob));
  parts.push(await runStep("analyze", analysisJob));
  return parts.join("\n");
}

/**
 * Everything the scheduler would end up doing over a day, in one go: the daily
 * pass, alerts and maintenance.
 *
 * The urgent alerts are not included: `alertsJob` already covers the critical
 * ones, and sending them again would duplicate them.
 */
export async function passAll(): Promise<string> {
  const parts: string[] = [];
  parts.push(await runStep("passada-diaria", dailyPass));
  parts.push(await runStep("notify", alertsJob));
  parts.push(await runStep("maintenance", maintenanceJob));
  return parts.join("\n");
}
