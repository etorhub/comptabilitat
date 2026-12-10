/**
 * Scheduler jobs. Installation administrators only.
 *
 * Each button starts the job in the background and answers straight away with
 * a `#toast` and the out-of-band fragments (`#en-curs`, `#historial-feines`,
 * …). The result is left in `job_runs`, visible in the history.
 *
 * The lock is in the database: the same top-level job cannot be started again
 * while it is still running (from the UI, cron or the CLI).
 */

import { Hono } from "hono";

import { Layout } from "../../components/layout.ts";
import { config } from "../../lib/config.ts";
import {
  AppError,
  ConflictError,
  fragment,
  idFromRoute,
  NotFoundError,
  moved,
  page,
  pushUrl,
  toast,
  withOob,
} from "../../lib/http.ts";
import { currentUser } from "../../middleware/session.ts";
import { myWorkspaces } from "../../middleware/workspace.ts";
import {
  lastRunPerJob,
  startJob,
  jobRunning,
  readRunning,
  readRun,
  readChildren,
  readHistory,
  runningJobNames,
  summaryHealth,
  syncRunsForRun,
} from "../../services/job-runs.ts";
import { analysisJob } from "../../workers/jobs/analyze.ts";
import { classificationJob } from "../../workers/jobs/classify.ts";
import { localModelJob } from "../../workers/jobs/llm.ts";
import { maintenanceJob } from "../../workers/jobs/maintenance.ts";
import { alertsJob, urgentAlertsJob } from "../../workers/jobs/notify.ts";
import { dailyReportsJob, monthlyReportsJob } from "../../workers/jobs/reports.ts";
import { dailyPass, nightlyPass, passAll } from "../../workers/jobs/pipelines.ts";
import { syncJob } from "../../workers/jobs/sync.ts";
import {
  ScheduleHealth,
  RunDetail,
  Running,
  scheduleEntries,
  type JobEntry,
  JobsList,
  HistoryList,
} from "./jobs.fragment.ts";
import { JobsPage } from "./jobs.page.ts";
import { attemptFromQuery, ATTEMPT_PARAM } from "../../lib/polling.ts";
import {
  type JobId,
  JOBS,
  jobSchema,
  filtersToService,
  historyFiltersSchema,
  historyFiltersToQuery,
  PIPELINE_STEPS,
} from "./jobs.schema.ts";

export const jobsRoutes = new Hono();

const JOBS_MODEL: ReadonlySet<JobId> = new Set([
  "passada-nocturna",
  "llm",
  "resums-diaris",
  "informes-mensuals",
]);

function catalog(): { passes: JobEntry[]; individuals: JobEntry[] } {
  const passes: JobEntry[] = [
    {
      id: "passada-diaria",
      title: "Passada diaria",
      description: "Sincronitza, classifica i analitza, en aquest ordre.",
    },
  ];
  if (config.ollamaEnabled) {
    passes.push({
      id: "passada-nocturna",
      title: "Passada nocturna",
      description: "El model local proposa categories i es torna a classificar.",
    });
  }
  passes.push({
    id: "totes",
    title: "Totes les tasques",
    description: "Passada diaria, nocturna (si hi ha model), avisos i manteniment.",
  });

  const individuals: JobEntry[] = [
    {
      id: "sync",
      title: "Sincronitzacio",
      description: "Importa els moviments de totes les connexions actives.",
    },
    {
      id: "classify",
      title: "Classificacio",
      description: "Aparella traspassos i classifica els moviments pendents.",
    },
  ];
  if (config.ollamaEnabled) {
    individuals.push(
      {
        id: "llm",
        title: "Model local",
        description: "Proposa una categoria per als comerços nous.",
      },
      {
        id: "resums-diaris",
        title: "Resums diaris",
        description: "Redacta el resum d'avui de com va el mes, espai per espai.",
      },
      {
        id: "informes-mensuals",
        title: "Informes mensuals",
        description: "Redacta (o refà) l'informe del mes passat de cada espai.",
      },
    );
  }
  individuals.push(
    {
      id: "analyze",
      title: "Analisi",
      description: "Recalcula recurrents, rebuts que falten i descoberts.",
    },
    {
      id: "notify",
      title: "Avisos",
      description: "Envia per correu tots els avisos pendents.",
    },
    {
      id: "notify-urgents",
      title: "Avisos urgents",
      description: "Envia nomes els avisos critics pendents.",
    },
    {
      id: "maintenance",
      title: "Manteniment",
      description: "Esborra sessions caducades, tanca importacions penjades i reassigna.",
    },
  );

  return { passes, individuals };
}

function resolveJob(id: JobId): () => Promise<string> {
  switch (id) {
    case "passada-diaria":
      return dailyPass;
    case "passada-nocturna":
      return nightlyPass;
    case "sync":
      return () => syncJob();
    case "classify":
      return classificationJob;
    case "llm":
      return () => localModelJob();
    case "resums-diaris":
      return () => dailyReportsJob();
    case "informes-mensuals":
      // A person asked for it: write it even if it exists or failed before.
      return () => monthlyReportsJob({ force: true });
    case "analyze":
      return analysisJob;
    case "notify":
      return alertsJob;
    case "notify-urgents":
      return urgentAlertsJob;
    case "maintenance":
      return maintenanceJob;
    case "totes":
      return () => passAll();
  }
}

async function pageData(filters = historyFiltersSchema.parse({})) {
  const { passes, individuals } = catalog();
  const names = [...new Set([...passes, ...individuals].map((f) => f.id))];
  const [latest, runningJobs, runningNames, health, history] = await Promise.all([
    lastRunPerJob([...names, ...JOBS]),
    readRunning(),
    runningJobNames(),
    summaryHealth(),
    readHistory(filtersToService(filters)),
  ]);
  return { passes, individuals, latest, runningJobs, runningNames, health, history, filters };
}

async function oobMonitor(filters = historyFiltersSchema.parse({})) {
  const data = await pageData(filters);
  const entries = scheduleEntries(data.latest);
  return [
    ScheduleHealth({
      health: data.health,
      oob: true,
    }),
    Running({ runs: data.runningJobs, oob: true }),
    JobsList({
      passes: data.passes,
      individuals: data.individuals,
      latest: data.latest,
      running: data.runningNames,
      entries,
      oob: true,
    }),
    HistoryList({ page: data.history, filters: data.filters, oob: true }),
  ];
}

// --- Page ------------------------------------------------------------------

jobsRoutes.get("/", async (c) => {
  if (!c.req.path.startsWith("/administracio/tasques")) {
    return moved(c, "/administracio/tasques");
  }
  const me = currentUser(c);
  const mine = await myWorkspaces(me.id);
  const filters = historyFiltersSchema.parse(c.req.query());
  const data = await pageData(filters);

  return page(
    c,
    Layout({
      title: "Tasques",
      user: me,
      csrfToken: c.get("csrfToken") ?? "",
      path: c.req.path,
      workspaces: mine,
      admin: true,
      legacy: false,
      children: JobsPage(data),
    }),
  );
});

// --- Fragments -------------------------------------------------------------

jobsRoutes.get("/fragment/historial", async (c) => {
  const filters = historyFiltersSchema.parse(c.req.query());
  const history = await readHistory(filtersToService(filters));
  pushUrl(c, `/administracio/tasques${historyFiltersToQuery(filters)}`);
  return fragment(c, HistoryList({ page: history, filters }));
});

jobsRoutes.get("/fragment/en-curs", async (c) => {
  const data = await pageData(historyFiltersSchema.parse({}));
  // The attempt counter comes in the URL: the poll has a limit and the server
  // holds it, not the client. See `lib/polling.ts`.
  const attempt = attemptFromQuery(c.req.query(ATTEMPT_PARAM));
  // The main target is `#en-curs` (no oob); the rest goes out of band.
  const entries = scheduleEntries(data.latest);
  return fragment(
    c,
    await withOob(
      Running({ runs: data.runningJobs, attempt }),
      ScheduleHealth({
        health: data.health,
        oob: true,
      }),
      JobsList({
        passes: data.passes,
        individuals: data.individuals,
        latest: data.latest,
        running: data.runningNames,
        entries,
        oob: true,
      }),
      HistoryList({
        page: data.history,
        filters: data.filters,
        oob: true,
      }),
    ),
  );
});

jobsRoutes.get("/fragment/execucio/:id", async (c) => {
  const id = idFromRoute(c.req.param("id"), "Aquesta execució no existeix");
  const run = await readRun(id);
  if (run === null) throw new NotFoundError("Aquesta execució no existeix");
  const [children, syncs] = await Promise.all([readChildren(id), syncRunsForRun(run)]);
  const nested = new Map<number, Awaited<ReturnType<typeof readChildren>>>();
  await Promise.all(
    children.map(async (child) => {
      if (PIPELINE_STEPS[child.jobName as JobId]) {
        nested.set(child.id, await readChildren(child.id));
      }
    }),
  );
  return fragment(c, RunDetail({ run, children, nested, syncs }));
});

// --- Mutations -------------------------------------------------------------

jobsRoutes.post("/", async (c) => {
  const parsed = jobSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) {
    c.header("HX-Reswap", "none");
    return fragment(c, toast("Aquesta tasca no existeix"), 422);
  }

  const id = parsed.data.feina;
  if (JOBS_MODEL.has(id) && !config.ollamaEnabled) {
    throw new AppError("El model local no esta actiu", 422);
  }

  if (await jobRunning(id)) {
    throw new ConflictError("Aquesta tasca ja esta corrent");
  }

  await startJob(id, "manual", resolveJob(id));

  c.header("HX-Reswap", "none");
  return fragment(
    c,
    await withOob(toast("La tasca ha començat", "success"), ...(await oobMonitor())),
  );
});
