/**
 * Dashboard, report and forecast routes.
 *
 * Everything is read-only: any member of the workspace can get in.
 */

import { Hono, type Context } from "hono";

import { workspacePage } from "../../components/workspace-page.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import { fragment, page, pushUrl } from "../../lib/http.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentUser } from "../../middleware/session.ts";
import { currentRole, currentWorkspace, myWorkspaces } from "../../middleware/workspace.ts";
import { switcherFacts } from "../../services/balances.ts";
import { listSeries } from "../../services/recurring-list.ts";
import { buildForecast } from "../../services/forecast.ts";
import { espaiOverviews, lastSync } from "../../services/overview.ts";
import {
  monthBounds,
  categoryBreakdown,
  categoryTrends,
  merchantBreakdown,
  merchantParts,
  monthlySeries,
  monthToDate,
  periodFigures,
  leftOutTransfers,
  tagReports,
  type MonthlyPoint,
} from "../../services/reports.ts";
import { latestTransactions } from "../../services/transactions.ts";
import {
  CategoriesContent,
  ReportsContent,
  ForecastContent,
  DashboardPage,
  ExpectedBalance,
  ForecastPage,
  ReportsPage,
  TagsReport,
} from "./analytics.page.ts";
import {
  dashboardSchema,
  forecastSchema,
  openMonth,
  previousRange,
  reportFiltersSchema,
  reportFiltersToQuery,
  reportRange,
  type ReportFilters,
} from "./analytics.schema.ts";

export const analyticsRoutes = new Hono();

// --- Dashboard -------------------------------------------------------------

analyticsRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  const { horitzo } = dashboardSchema.parse(c.req.query());

  const user = currentUser(c);
  const today = todayLocal();
  const espais = await myWorkspaces(user.id);

  const [overviews, syncedOn, latest, month, forecast] = await Promise.all([
    espaiOverviews(espais),
    lastSync(workspace.id),
    latestTransactions(workspace.id, today, 3),
    monthToDate(workspace.id, today),
    buildForecast(workspace, horitzo),
  ]);
  const canReview = new Set(
    espais.filter((espai) => roleAtLeast(espai.role, "editor")).map((espai) => espai.id),
  );

  return page(
    c,
    await workspacePage(
      c,
      workspace.name,
      DashboardPage({
        code: workspace.code,
        personName: user.fullName,
        today,
        syncedOn,
        espais: overviews.map((espai) => ({ ...espai, canReview: canReview.has(espai.id) })),
        latest,
        month,
        forecast,
      }),
      { legacy: false },
    ),
  );
});

analyticsRoutes.get("/fragment/saldo-previst", async (c) => {
  const workspace = currentWorkspace(c);
  const { horitzo } = dashboardSchema.parse(c.req.query());
  const forecast = await buildForecast(workspace, horitzo);

  pushUrl(c, `/e/${workspace.code}${horitzo === 90 ? "" : `?horitzo=${horitzo}`}`);

  return fragment(c, ExpectedBalance({ code: workspace.code, forecast }));
});

// --- Reports ---------------------------------------------------------------

/**
 * The open month, with whatever has already been booked in it.
 *
 * An empty month is still returned: the chart has a point to flag, and the
 * totals (which use the closed range) do not include it.
 */
async function appendOpenMonth(
  ledgerId: number,
  closed: MonthlyPoint[],
  open: { periode: string; inProgress: true } | null,
  today: string,
): Promise<MonthlyPoint[]> {
  if (open === null) return closed;

  const [first] = monthBounds(today);
  const rows = await monthlySeries([ledgerId], first, today);
  const found = rows.find((row) => row.periode === open.periode);
  const point = found ?? {
    periode: open.periode,
    income: "0.00",
    expenses: "0.00",
    fixedExpenses: "0.00",
    variableExpenses: "0.00",
    cleaned: "0.00",
  };
  return [...closed, { ...point, inProgress: true }];
}

async function reportData(ledgerId: number, query: Record<string, string>) {
  const today = todayLocal();
  const filters = reportFiltersSchema.parse(query);
  const [des, to] = reportRange(filters, today);
  const open = openMonth(filters, today);

  const [closedMonths, expensesPerCategory, incomeByCategory, merchantList, transfers] =
    await Promise.all([
      monthlySeries([ledgerId], des, to),
      // No cut: each breakdown has to sum to Despeses.
      categoryBreakdown([ledgerId], des, to, true, Number.MAX_SAFE_INTEGER),
      categoryBreakdown([ledgerId], des, to, false),
      merchantBreakdown([ledgerId], des, to, Number.MAX_SAFE_INTEGER),
      leftOutTransfers([ledgerId], des, to),
    ]);

  return {
    filters,
    figures: periodFigures(closedMonths, des, to),
    range: [des, to] as [string, string],
    monthly: await appendOpenMonth(ledgerId, closedMonths, open, today),
    openMonth: open?.periode ?? null,
    expensesPerCategory,
    expensesPerMerchant: merchantParts(merchantList, expensesPerCategory),
    incomeByCategory,
    transfers,
  };
}

/** The Categories tab: the same period, against the one before it. */
async function categoriesContent(c: Context, filters: ReportFilters) {
  const workspace = currentWorkspace(c);
  const range = reportRange(filters, todayLocal());
  return CategoriesContent({
    code: workspace.code,
    filters,
    range,
    openMonth: openMonth(filters, todayLocal())?.periode ?? null,
    trends: await categoryTrends(
      workspace.id,
      range,
      previousRange(filters, range),
      filters.direction === "despeses",
    ),
  });
}

analyticsRoutes.get("/informes", async (c) => {
  const workspace = currentWorkspace(c);
  const tabQuery = c.req.query("tab");
  const tab = tabQuery === "categories" || tabQuery === "etiquetes" ? tabQuery : "resum";
  const code = workspace.code;

  const content =
    tab === "etiquetes"
      ? TagsReport({
          code,
          ...(await tagReports(workspace.id)),
          // Managing tags lives behind the same gate as Configuració.
          canManage: roleAtLeast(currentRole(c), "admin"),
          canRemove: roleAtLeast(currentRole(c), "admin"),
          kept: c.req.queries("mante") ?? [],
        })
      : tab === "categories"
        ? await categoriesContent(c, reportFiltersSchema.parse(c.req.query()))
        : ReportsContent({ code, ...(await reportData(workspace.id, c.req.query())) });

  return page(
    c,
    await workspacePage(c, "Informes", ReportsPage({ code, tab, content }), { legacy: false }),
  );
});

analyticsRoutes.get("/informes/fragment/contingut", async (c) => {
  const workspace = currentWorkspace(c);
  const filters = reportFiltersSchema.parse(c.req.query());
  pushUrl(c, `/e/${workspace.code}/informes${reportFiltersToQuery(filters)}`);

  return fragment(
    c,
    filters.tab
      ? await categoriesContent(c, filters)
      : ReportsContent({
          code: workspace.code,
          ...(await reportData(workspace.id, c.req.query())),
        }),
  );
});

// --- Forecast --------------------------------------------------------------

async function forecastData(c: Context) {
  const workspace = currentWorkspace(c);
  const { horitzo } = forecastSchema.parse(c.req.query());
  const [forecast, facts, recurrents] = await Promise.all([
    buildForecast(workspace, horitzo),
    switcherFacts([workspace.id]),
    listSeries(workspace.id, { statuses: ["active"] }),
  ]);
  const account = facts.get(workspace.id);

  return {
    horitzo,
    props: {
      code: workspace.code,
      forecast,
      accountLabel:
        account?.accountCount === 1
          ? (account.accountName ?? "Compte")
          : `${account?.accountCount ?? 0} comptes`,
      recurrents: recurrents.length,
      canConfigure: roleAtLeast(currentRole(c), "admin"),
    },
  };
}

analyticsRoutes.get("/previsio", async (c) => {
  const { props } = await forecastData(c);

  return page(c, await workspacePage(c, "Previsió", ForecastPage(props), { legacy: false }));
});

analyticsRoutes.get("/previsio/fragment/grafic", async (c) => {
  const { horitzo, props } = await forecastData(c);

  pushUrl(c, `/e/${props.code}/previsio${horitzo === 90 ? "" : `?horitzo=${horitzo}`}`);

  return fragment(c, ForecastContent(props));
});
