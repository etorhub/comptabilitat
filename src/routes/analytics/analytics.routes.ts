/**
 * Dashboard, report and forecast routes.
 *
 * Everything is read-only: any member of the workspace can get in.
 */

import { and, count, eq, inArray } from "drizzle-orm";
import { Hono, type Context } from "hono";

import { workspacePage } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import { alerts, roleAtLeast } from "../../db/schema/index.ts";
import { fragment, page, pushUrl } from "../../lib/http.ts";
import { addDays, todayLocal } from "../../lib/time.ts";
import { currentUser } from "../../middleware/session.ts";
import { currentRole, currentWorkspace } from "../../middleware/workspace.ts";
import {
  workspaceBalance,
  balanceSeries,
  monthlyBalanceChanges,
  switcherFacts,
} from "../../services/balances.ts";
import { listSeries } from "../../services/recurring-list.ts";
import { buildForecast } from "../../services/forecast.ts";
import {
  countPendingReview,
  countUnclassified,
  incomeAndExpenses,
  monthBounds,
  categoryBreakdown,
  merchantBreakdown,
  merchantParts,
  monthlySeries,
  periodFigures,
  leftOutTransfers,
  tagReports,
  type MonthlyPoint,
} from "../../services/reports.ts";
import {
  ReportsContent,
  ForecastContent,
  DashboardPage,
  ForecastPage,
  ReportsPage,
  TagsReport,
} from "./analytics.page.ts";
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
          canManage: currentUser(c).isAdmin,
          canRemove: currentUser(c).isAdmin && roleAtLeast(currentRole(c), "editor"),
          kept: c.req.queries("mante") ?? [],
        })
      : ReportsContent({ code, ...(await reportData(workspace.id, c.req.query())) });

  return page(
    c,
    await workspacePage(c, "Informes", ReportsPage({ code, tab, content }), { legacy: false }),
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
