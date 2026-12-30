/**
 * Fragments of the jobs page.
 *
 * `HistoryList` and `Running` are returned both from the page and from the
 * fragment routes and the mutations. The poll in `Running` is the same
 * exception documented in AGENTS.md as the connections one: it stops by
 * itself when there is no `running` job left.
 */

import { html, raw } from "hono/html";

import { Field, Select } from "../../components/form.ts";
import { Icon, StatusPill } from "../../components/ui.ts";
import type { JobRun, JobStatus, SyncRun } from "../../db/schema/index.ts";
import { config } from "../../lib/config.ts";
import { syncedAt } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import type { HistoryPage } from "../../services/job-runs.ts";
import { oobAttributes } from "../../lib/oob.ts";
import { poll, pollExhausted } from "../../lib/polling.ts";
import {
  STATUS_LABELS,
  JOB_LABELS,
  TRIGGER_LABELS,
  type JobId,
  JOBS,
  type HistoryFilters,
  historyFiltersToQuery,
  PASSES_CONTAINING,
} from "./jobs.schema.ts";

export interface JobEntry {
  id: JobId;
  description: string;
}

const exactTime = new Intl.DateTimeFormat("ca-ES", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: config.timezone,
});

function jobLabel(name: string): string {
  return JOB_LABELS[name as JobId] ?? name;
}

const TONES: Record<JobStatus, "ok" | "warn" | "neg" | "info"> = {
  success: "ok",
  partial: "warn",
  failed: "neg",
  running: "info",
};

/** The three kinds of run share their states, imports included. */
function State(status: JobStatus): Html {
  return StatusPill({ tone: TONES[status], label: STATUS_LABELS[status] });
}

function duration(run: JobRun): string {
  const fi = run.finishedAt?.getTime() ?? Date.now();
  const seconds = Math.max(0, Math.round((fi - run.startedAt.getTime()) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const min = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (min < 60) return rest === 0 ? `${min} min` : `${min} min ${rest} s`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min`;
}

function excerpt(text: string, max = 120): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1)}…`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** The steps of a pass, in the order they ran. */
function Steps({ runs, nested }: { runs: JobRun[]; nested?: Map<number, JobRun[]> }): Html {
  return html`<ol class="feines-passos">
    ${runs.map((run) => {
      const inner = nested?.get(run.id) ?? [];
      return html`<li>
        <span>${jobLabel(run.jobName)}</span> ${State(run.status)}
        <span class="t-caption">${duration(run)}</span>
        ${inner.length > 0 ? Steps({ runs: inner }) : ""}
      </li>`;
    })}
  </ol>` as Html;
}

function buttonBlocked(id: JobId, running: Set<string>): boolean {
  if (running.has(id)) return true;
  for (const pass of PASSES_CONTAINING[id] ?? []) {
    if (running.has(pass)) return true;
  }
  // If a step this pass would include is running, do not start it again.
  if (id === "passada-diaria" || id === "totes") {
    for (const step of ["sync", "classify", "analyze"] as const) {
      if (running.has(step)) return true;
    }
  }
  if (id === "totes") {
    for (const step of ["notify", "maintenance", "passada-diaria"] as const) {
      if (running.has(step)) return true;
    }
  }
  return false;
}

export interface JobsTableProps {
  jobs: JobEntry[];
  latest: Map<string, JobRun>;
  running: Set<string>;
  /** Runs that went wrong in the last 24 hours. */
  failed24h: number;
  oob?: boolean;
}

/** Every job, once: when it runs, how the last one went, and running it now. */
export function JobsTable(props: JobsTableProps): Html {
  const { jobs, latest, running, failed24h, oob = false } = props;
  return html`<section ${oobAttributes("llista-feines", oob)} class="card admin-taula">
    <div class="card-head">
      <h2 class="t-h2">Tasques programades</h2>
      ${
        failed24h === 0
          ? StatusPill({ tone: "ok", label: "Cap error en 24 h", icon: "check" })
          : StatusPill({
              tone: "neg",
              label: `${failed24h} ${failed24h === 1 ? "error" : "errors"} en 24 h`,
              icon: "alert",
            })
      }
    </div>
    <div class="tbl-wrap">
      <table class="tbl taula-blocs feines-taula">
        <thead>
          <tr>
            <th scope="col">Tasca</th>
            <th scope="col">Horari</th>
            <th scope="col">Darrera execució</th>
            <th scope="col">Estat</th>
            <th scope="col"><span class="visualment-ocult">Executa</span></th>
          </tr>
        </thead>
        <tbody>
          ${jobs.map((job) => JobRow({ job, last: latest.get(job.id), blocked: buttonBlocked(job.id, running) }))}
        </tbody>
      </table>
    </div>
    <div class="card-foot">
      <details class="t-caption">
        <summary>Les execucions manuals i les de la consola també queden a l'historial</summary>
        Des del servidor, les mateixes tasques es llancen amb
        <code class="spec">bun run jobs</code>.
      </details>
    </div>
  </section>` as Html;
}

function JobRow(props: { job: JobEntry; last: JobRun | undefined; blocked: boolean }): Html {
  const { job, last, blocked } = props;
  const title = jobLabel(job.id);
  return html`<tr>
    <td>
      <div class="m-body">
        <span class="m-name">${title}</span>
        <span class="m-meta">${job.description}</span>
      </div>
    </td>
    <td class="t-2 cel-ample">${SCHEDULES[job.id] ?? "—"}</td>
    <td class="${last ? "t-2" : "t-muted"}">
      ${
        last
          ? html`<time datetime="${last.startedAt.toISOString()}">${syncedAt(last.startedAt)}</time>
              · ${duration(last)}`
          : "Encara no"
      }
    </td>
    <td>${last ? State(last.status) : StatusPill({ tone: "neutral", label: "Mai executada" })}</td>
    <td class="r">
      <form hx-post="/feines" hx-swap="none" hx-disabled-elt="find button">
        <input type="hidden" name="feina" value="${job.id}" />
        <button
          type="submit"
          class="btn btn-ghost btn-sm"
          aria-label="Executa: ${title}"
          ${blocked ? raw("disabled") : ""}
        >
          ${Icon("play", "sm")}Executa
        </button>
      </form>
    </td>
  </tr>` as Html;
}

const daily = (hour: number, minute: number) => `Cada dia, ${pad2(hour)}:${pad2(minute)}`;

/** When the scheduler starts each one. What is not here only runs by hand or in a pass. */
const SCHEDULES: Partial<Record<JobId, string>> = {
  "passada-diaria": daily(config.syncCronHour, config.syncCronMinute),
  analyze: daily(config.analysisCronHour, 45),
  notify: daily(config.notifyCronHour, 0),
  "notify-urgents": "Cada hora, :05",
  maintenance: daily(4, 30),
};

/**
 * Top-level jobs still running.
 *
 * **A poll, with a limit.** While there are any, the fragment asks for the
 * next attempt; when the job finishes, the new fragment no longer carries a
 * trigger and HTMX stops. And if it never finishes —a process that dies
 * halfway leaves the row `running` forever— the attempt count runs out and
 * says so, instead of asking indefinitely. See `lib/polling.ts`.
 */
export function Running({
  runs,
  attempt = 0,
  oob = false,
}: {
  runs: JobRun[];
  attempt?: number;
  oob?: boolean;
}): Html {
  const running = runs.length > 0;
  const exhausted = running && pollExhausted(attempt);
  return html`<div
    ${oobAttributes("en-curs", oob)}
    ${running ? poll({ url: "/feines/fragment/en-curs", target: "#en-curs", attempt }) : ""}
    role="status"
    aria-live="polite"
  >
    ${
      running
        ? html`<div class="notice is-info">
            <ul class="llista-neta feines-en-curs">
              ${runs.map(
                (run) => html`<li>
                  ${exhausted ? "" : html`<span class="filador" aria-hidden="true"></span>`}
                  <b>${jobLabel(run.jobName)}</b> en curs, ${TRIGGER_LABELS[run.trigger].toLocaleLowerCase("ca")},
                  ${duration(run)}
                </li>`,
              )}
              ${
                exhausted
                  ? html`<li>
                      Fa massa estona que dura i s'ha deixat de comprovar.
                      <a href="/administracio/tasques">Torna-ho a mirar</a>.
                    </li>`
                  : ""
              }
            </ul>
          </div>`
        : ""
    }
  </div>` as Html;
}

export function HistoryFilterBar({ filters }: { filters: HistoryFilters }): Html {
  const jobOptions = JOBS.map((id) => ({ value: id, text: JOB_LABELS[id] }));
  return html`<form
    class="feines-filtres"
    hx-get="/feines/fragment/historial"
    hx-target="#historial-feines"
    hx-swap="outerHTML"
    hx-trigger="change, submit"
  >
    ${Select({
      name: "feina",
      tag: "Tasca",
      value: filters.feina ?? "",
      empty: "Totes",
      options: jobOptions,
    })}
    ${Select({
      name: "estat",
      tag: "Estat",
      value: filters.estat ?? "",
      empty: "Tots",
      options: Object.entries(STATUS_LABELS).map(([value, text]) => ({ value, text })),
    })}
    ${Select({
      name: "origen",
      tag: "Origen",
      value: filters.origen ?? "",
      empty: "Tots",
      options: Object.entries(TRIGGER_LABELS).map(([value, text]) => ({ value, text })),
    })}
    ${Field({
      name: "des_de",
      tag: "Des de",
      type: "date",
      value: filters.des_de ?? "",
    })}
    ${Field({
      name: "fins_a",
      tag: "Fins a",
      type: "date",
      value: filters.fins_a ?? "",
    })}
  </form>` as Html;
}

function RunRow(run: JobRun, children: JobRun[]): Html {
  const summary = run.error || run.summary;
  return html`<tr>
    <td>
      <a
        class="m-name"
        href="/administracio/tasques#execucio-${run.id}"
        hx-get="/feines/fragment/execucio/${run.id}"
        hx-target="#detall-execucio"
        hx-swap="innerHTML show:top"
        >${jobLabel(run.jobName)}</a
      >
      ${
        children.length > 0
          ? html`<span class="t-caption">${String(children.length)} passos</span>`
          : ""
      }
    </td>
    <td class="t-2">${TRIGGER_LABELS[run.trigger]}</td>
    <td>${State(run.status)}</td>
    <td class="t-2">
      <time datetime="${run.startedAt.toISOString()}">${exactTime.format(run.startedAt)}</time>
      · ${duration(run)}
    </td>
    <td class="t-2 feines-resultat">${summary ? excerpt(summary) : "—"}</td>
  </tr>` as Html;
}

function HistorySteps({ filters, total }: { filters: HistoryFilters; total: number }): Html {
  const limit = 30;
  const last = Math.max(0, Math.ceil(total / limit) - 1);
  const link = (p: number) =>
    `/feines/fragment/historial${historyFiltersToQuery({ ...filters, pagina: p })}`;

  return html`<nav class="paginacio" aria-label="Paginació">
    <button
      type="button"
      class="btn btn-sm"
      ${filters.pagina <= 0 ? raw("disabled") : ""}
      hx-get="${link(filters.pagina - 1)}"
      hx-target="#historial-feines"
      hx-swap="outerHTML"
    >
      Anterior
    </button>
    <span class="t-caption">
      Pàgina ${String(filters.pagina + 1)} de ${String(last + 1)}
    </span>
    <button
      type="button"
      class="btn btn-sm"
      ${filters.pagina >= last ? raw("disabled") : ""}
      hx-get="${link(filters.pagina + 1)}"
      hx-target="#historial-feines"
      hx-swap="outerHTML"
    >
      Següent
    </button>
  </nav>` as Html;
}

/**
 * Every run, whoever started it. It is the log behind the table, so it stays
 * closed until somebody looks for something in it.
 */
export function HistoryList({
  page,
  filters,
  oob = false,
}: {
  page: HistoryPage;
  filters: HistoryFilters;
  oob?: boolean;
}): Html {
  const from = page.total === 0 ? 0 : page.page * page.limit + 1;
  const to = Math.min((page.page + 1) * page.limit, page.total);

  return html`<div ${oobAttributes("historial-feines", oob)}>
    ${HistoryFilterBar({ filters })}
    ${
      page.items.length === 0
        ? html`<p class="feines-buit t-muted">Cap execució encaixa amb això.</p>`
        : html`<div class="tbl-wrap">
              <table class="tbl taula-blocs">
                <thead>
                  <tr>
                    <th scope="col">Tasca</th>
                    <th scope="col">Origen</th>
                    <th scope="col">Estat</th>
                    <th scope="col">Quan</th>
                    <th scope="col">Resultat</th>
                  </tr>
                </thead>
                <tbody>
                  ${page.items.map((run) => RunRow(run, page.children.get(run.id) ?? []))}
                </tbody>
              </table>
            </div>
            <div class="card-foot">
              <span class="t-caption">${String(from)}–${String(to)} de ${String(page.total)}</span>
              ${HistorySteps({ filters, total: page.total })}
            </div>`
    }
  </div>` as Html;
}

export function RunDetail({
  run,
  children,
  nested,
  syncs,
}: {
  run: JobRun;
  children: JobRun[];
  nested?: Map<number, JobRun[]>;
  syncs: SyncRun[];
}): Html {
  return html`<article id="execucio-${run.id}" class="card card-pad feines-detall">
    <div class="toolbar">
      <h3 class="t-h3">${jobLabel(run.jobName)}</h3>
      ${State(run.status)}
      <span class="t-caption">
        ${TRIGGER_LABELS[run.trigger]} ·
        <time datetime="${run.startedAt.toISOString()}">${exactTime.format(run.startedAt)}</time>
        · ${duration(run)}
      </span>
    </div>
    ${children.length > 0 ? Steps({ runs: children, nested }) : ""}
    ${run.error ? html`<p class="feines-error">${run.error}</p>` : ""}
    ${
      run.summary
        ? html`<pre class="feines-resum">${run.summary}</pre>`
        : run.error
          ? ""
          : html`<p class="t-muted">Sense resum.</p>`
    }
    ${
      syncs.length > 0
        ? html`<ul class="feines-passos">
            ${syncs.map(
              (s) => html`<li>
                <span>Importació del banc</span> ${State(s.status)}
                <span class="t-caption">
                  ${String(s.transactionsInserted)} nous, ${String(s.transactionsUpdated)}
                  actualitzats, ${String(s.accountsSynced)} comptes${s.error ? `: ${excerpt(s.error, 80)}` : ""}
                </span>
              </li>`,
            )}
          </ul>`
        : ""
    }
  </article>` as Html;
}
