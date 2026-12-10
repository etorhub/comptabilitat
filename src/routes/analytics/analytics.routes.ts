/**
 * Dashboard, report and forecast routes.
 *
 * Everything is read-only: any member of the workspace can get in.
 */

import { and, count, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";

import { workspacePage } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import { alerts } from "../../db/schema/index.ts";
import { config } from "../../lib/config.ts";
import { fragment, page, pushUrl } from "../../lib/http.ts";
import { addDays, todayLocal } from "../../lib/time.ts";
import { currentUser } from "../../middleware/session.ts";
import { currentWorkspace } from "../../middleware/workspace.ts";
import {
  workspaceBalance,
  balanceSeries,
  monthlyBalanceChanges,
} from "../../services/balances.ts";
import { latestDaily, type ReportView } from "../../services/ai-reports.ts";
import { listTags } from "../../services/tags.ts";
import { buildForecast } from "../../services/forecast.ts";
import {
  countPendingReview,
  countUnclassified,
  incomeAndExpenses,
  monthBounds,
  categoryBreakdown,
  merchantBreakdown,
  monthlySeries,
  transferSummary,
  type MonthlyPoint,
} from "../../services/reports.ts";
import {
  ReportsContent,
  ForecastContent,
  DashboardPage,
  ForecastPage,
  ReportsPage,
} from "./analytics.page.ts";
import type { Brief } from "./analytics.fragment.ts";
import {
  dashboardSchema,
  forecastSchema,
  openMonth,
  reportFiltersSchema,
  reportFiltersToQuery,
  reportRange,
} from "./analytics.schema.ts";

export const analyticsRoutes = new Hono();

/** Alerts that have not been dismissed yet. */
async function activeAlerts(ledgerId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(alerts)
    .where(and(eq(alerts.ledgerId, ledgerId), inArray(alerts.status, ["new", "read"])));
  return row?.n ?? 0;
}

/** The latest brief as the cards draw it, only once the model has written it. */
function briefOf(report: ReportView | null): Brief | null {
  if (report?.text == null) return null;
  return { period: report.period, resum: report.text.resum, punts: report.text.punts };
}

// --- Dashboard -------------------------------------------------------------

analyticsRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  const { days } = dashboardSchema.parse(c.req.query());

  const today = todayLocal();
  const [start] = monthBounds(today);
  const monthlyFrom = addDays(today, -365);

  const [
    balance,
    currentMonth,
    toReview,
    unclassified,
    alertCount,
    monthly,
    categories,
    balances,
    balanceChanges,
    latest,
  ] = await Promise.all([
    workspaceBalance(workspace.id),
    incomeAndExpenses([workspace.id], start, today),
    countPendingReview([workspace.id]),
    countUnclassified([workspace.id]),
    activeAlerts(workspace.id),
    monthlySeries([workspace.id], monthlyFrom, today),
    categoryBreakdown([workspace.id], null, null, true, 9),
    balanceSeries([workspace.id], addDays(today, -days), today),
    monthlyBalanceChanges([workspace.id], today),
    latestDaily(workspace.id),
  ]);

  return page(
    c,
    await workspacePage(
      c,
      workspace.name,
      DashboardPage({
        code: workspace.code,
        workspaceName: workspace.name,
        workspaceColor: workspace.color,
        balance: balance.total,
        balanceDate: balance.date,
        currentMonth,
        toReview,
        unclassified,
        activeAlerts: alertCount,
        canSeeAlerts: currentUser(c).isAdmin,
        monthly,
        categories,
        balances,
        balanceChanges,
        brief: briefOf(latest),
        briefsEnabled: config.ollamaEnabled,
      }),
      { legacy: false },
    ),
  );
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

  const [totals, closedMonths, expensesPerCategory, incomeByCategory, merchantList, transfers] =
    await Promise.all([
      incomeAndExpenses([ledgerId], des, to),
      monthlySeries([ledgerId], des, to),
      categoryBreakdown([ledgerId], des, to, true),
      categoryBreakdown([ledgerId], des, to, false),
      merchantBreakdown([ledgerId], des, to, 10),
      transferSummary([ledgerId], des, to),
    ]);

  return {
    filters,
    totals,
    monthly: await appendOpenMonth(ledgerId, closedMonths, open, today),
    openMonth: open?.periode ?? null,
    expensesPerCategory,
    incomeByCategory,
    merchantList,
    transfers,
  };
}

analyticsRoutes.get("/informes", async (c) => {
  const workspace = currentWorkspace(c);
  const tabQuery = c.req.query("tab");
  const tab = tabQuery === "categories" || tabQuery === "etiquetes" ? tabQuery : "resum";
  const [data, latest, tags] = await Promise.all([
    reportData(workspace.id, c.req.query()),
    latestDaily(workspace.id),
    tab === "etiquetes" ? listTags(workspace.id) : Promise.resolve([]),
  ]);
  const brief = briefOf(latest);

  return page(
    c,
    await workspacePage(
      c,
      "Informes",
      ReportsPage({
        code: workspace.code,
        brief,
        briefsEnabled: config.ollamaEnabled,
        tab,
        tags,
        ...data,
      }),
      { legacy: false },
    ),
  );
});

analyticsRoutes.get("/informes/fragment/contingut", async (c) => {
  const workspace = currentWorkspace(c);
  const { filters, ...data } = await reportData(workspace.id, c.req.query());

  const tab = c.req.query("tab");
  const base = `/e/${workspace.code}/informes${reportFiltersToQuery(filters)}`;
  const withTab =
    tab === "categories" || tab === "etiquetes"
      ? `${base}${base.includes("?") ? "&" : "?"}tab=${tab}`
      : base;
  pushUrl(c, withTab);

  return fragment(c, ReportsContent({ code: workspace.code, filters, ...data }));
});

// --- Forecast --------------------------------------------------------------

analyticsRoutes.get("/previsio", async (c) => {
  const workspace = currentWorkspace(c);
  const { horitzo } = forecastSchema.parse(c.req.query());
  const forecast = await buildForecast(workspace, horitzo);

  return page(
    c,
    await workspacePage(c, "Previsió", ForecastPage({ code: workspace.code, forecast }), {
      legacy: false,
    }),
  );
});

analyticsRoutes.get("/previsio/fragment/grafic", async (c) => {
  const workspace = currentWorkspace(c);
  const { horitzo } = forecastSchema.parse(c.req.query());
  const forecast = await buildForecast(workspace, horitzo);

  pushUrl(c, `/e/${workspace.code}/previsio${horitzo === 90 ? "" : `?horitzo=${horitzo}`}`);

  return fragment(c, ForecastContent({ code: workspace.code, forecast }));
});
