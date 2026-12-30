/**
 * Page of scheduler jobs and their history.
 */

import { html, raw } from "hono/html";

import { PageHead } from "../../components/ui.ts";
import { copy } from "../../copy.ts";
import type { JobRun } from "../../db/schema/index.ts";
import type { Html } from "../../lib/html.ts";
import type { HistoryPage } from "../../services/job-runs.ts";
import { HistoryList, JobsTable, Running, type JobEntry } from "./jobs.fragment.ts";
import { historyFiltersToQuery, type HistoryFilters } from "./jobs.schema.ts";

export interface JobsPageProps {
  jobs: JobEntry[];
  latest: Map<string, JobRun>;
  runningJobs: JobRun[];
  running: Set<string>;
  failed24h: number;
  history: HistoryPage;
  filters: HistoryFilters;
}

export function JobsPage(props: JobsPageProps): Html {
  const { jobs, latest, runningJobs, running, failed24h, history, filters } = props;
  // A link that filters the history is a link to the history.
  const asked = historyFiltersToQuery(filters) !== "";

  return html`
    ${PageHead({ title: copy.tasques, sub: copy.administracioSub })}
    ${Running({ runs: runningJobs })}
    ${JobsTable({ jobs, latest, running, failed24h })}
    <details class="card admin-taula feines-historial" ${asked ? raw("open") : ""}>
      <summary class="card-head">
        <h2 class="t-h2">Historial</h2>
        <span class="t-caption">Totes les execucions, programades i manuals</span>
      </summary>
      ${HistoryList({ page: history, filters })}
    </details>
    <div id="detall-execucio" aria-live="polite"></div>
  ` as Html;
}
