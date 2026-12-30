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
import { sidebarEspais } from "../../components/workspace-page.ts";
import {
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
import { maintenanceJob } from "../../workers/jobs/maintenance.ts";
import { alertsJob, urgentAlertsJob } from "../../workers/jobs/notify.ts";
import { dailyPass, passAll } from "../../workers/jobs/pipelines.ts";
import { syncJob } from "../../workers/jobs/sync.ts";
import { HistoryList, JobsTable, RunDetail, Running, type JobEntry } from "./jobs.fragment.ts";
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

/** The catalogue, in the order of the table. Their names are in `JOB_LABELS`. */
const CATALOG: JobEntry[] = [
  { id: "passada-diaria", description: "Sincronització → Classificació → Anàlisi" },
  { id: "sync", description: "Importa els moviments de tots els bancs actius" },
  { id: "classify", description: "Aparella traspassos i classifica el que està pendent" },
  { id: "analyze", description: "Recurrents, rebuts que falten i descoberts" },
  { id: "notify", description: "Envia per correu els avisos pendents" },
  { id: "notify-urgents", description: "Envia només els avisos crítics" },
  { id: "maintenance", description: "Tanca sessions caducades i importacions encallades" },
  { id: "totes", description: "Passada diària → Avisos → Manteniment" },
];

function resolveJob(id: JobId): () => Promise<string> {
  switch (id) {
    case "passada-diaria":
      return dailyPass;
    case "sync":
      return () => syncJob();
    case "classify":
      return classificationJob;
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
  const [latest, runningJobs, running, { failed24h }, history] = await Promise.all([
    lastRunPerJob([...JOBS]),
    readRunning(),
    runningJobNames(),
    summaryHealth(),
    readHistory(filtersToService(filters)),
  ]);
  return { jobs: CATALOG, latest, runningJobs, running, failed24h, history, filters };
}

type PageData = Awaited<ReturnType<typeof pageData>>;

/** What changes besides `#en-curs` when a run starts or ends. */
function oobTables(data: PageData) {
  return [
    JobsTable({ ...data, oob: true }),
    HistoryList({ page: data.history, filters: data.filters, oob: true }),
  ];
}

// --- Page ------------------------------------------------------------------

jobsRoutes.get("/", async (c) => {
  if (!c.req.path.startsWith("/administracio/tasques")) {
    return moved(c, "/administracio/tasques");
  }
  const me = currentUser(c);
  const mine = await sidebarEspais(me.id);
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
  return fragment(
    c,
    await withOob(Running({ runs: data.runningJobs, attempt }), ...oobTables(data)),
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

  if (await jobRunning(id)) {
    throw new ConflictError("Aquesta tasca ja està en marxa");
  }

  await startJob(id, "manual", resolveJob(id));

  c.header("HX-Reswap", "none");
  const data = await pageData();
  return fragment(
    c,
    await withOob(
      toast("La tasca ha començat", "success"),
      Running({ runs: data.runningJobs, oob: true }),
      ...oobTables(data),
    ),
  );
});
