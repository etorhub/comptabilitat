/**
 * Dashboard, report and forecast routes.
 *
 * Everything is read-only: any member of the workspace can get in.
 */

import { Hono, type Context } from "hono";

import { workspacePage } from "../../components/workspace-page.ts";
import { copy } from "../../copy.ts";
import { roleAtLeast, type Ledger } from "../../db/schema/index.ts";
import { fragment, page, pushUrl } from "../../lib/http.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentRole, currentWorkspace } from "../../middleware/workspace.ts";
import { switcherFacts } from "../../services/balances.ts";
import type { MoneyString } from "../../lib/money.ts";
import { monthBills } from "../../services/bills.ts";
import { coverage } from "../../services/coverage.ts";
import { moneyFlow } from "../../services/money-flow.ts";
import { subscriptions } from "../../services/subscriptions.ts";
import { savingsView } from "../../services/savings.ts";
import { listSeries } from "../../services/recurring-list.ts";
import { buildForecast } from "../../services/forecast.ts";
import { workspacePredictability } from "../../services/predictability.ts";
import { lastSync } from "../../services/overview.ts";
import {
  monthBounds,
  categoryBreakdown,
  categoryTrends,
  merchantBreakdown,
  merchantParts,
  monthlySeries,
  monthToDate,
  variableByNow,
  periodFigures,
  leftOutTransfers,
  tagReports,
  type MonthlyPoint,
} from "../../services/reports.ts";
import { latestTransactions, transactionInWorkspace } from "../../services/transactions.ts";
import {
  CategoriesContent,
  ReportsContent,
  ForecastContent,
  ExpectedBalance,
  ForecastPage,
  ReportsPage,
  TagsReport,
} from "./analytics.page.ts";
import { PredictabilityContent } from "./predictability.page.ts";
import { CoverageCard, ExpensesSummary, PersonalSummary } from "./summary.page.ts";
import {
  dashboardSchema,
  flowSchema,
  forecastSchema,
  predictabilitySchema,
  openMonth,
  previousRange,
  reportFiltersSchema,
  reportFiltersToQuery,
  reportRange,
  type ReportFilters,
} from "./analytics.schema.ts";

export const analyticsRoutes = new Hono();

// --- Resum -----------------------------------------------------------------

analyticsRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  const { horitzo } = dashboardSchema.parse(c.req.query());
  const today = todayLocal();

  const [syncedOn, latest, forecast] = await Promise.all([
    lastSync(workspace.id),
    latestTransactions(workspace.id, today, 3),
    buildForecast(workspace, horitzo),
  ]);
  const common = { code: workspace.code, today, syncedOn, latest, forecast };

  return page(
    c,
    await workspacePage(
      c,
      `${copy.resum} de ${workspace.name}`,
      workspace.kind === "expenses"
        ? ExpensesSummary({
            ...common,
            name: workspace.name,
            choice: flowSchema.parse(c.req.query()),
            ...(await expensesData(workspace.id, forecast.openingBalance, today)),
          })
        : PersonalSummary({ ...common, ...(await personalData(workspace, today)) }),
      { legacy: false },
    ),
  );
});

async function expensesData(ledgerId: number, balance: MoneyString, today: string) {
  const [covered, bills] = await Promise.all([
    coverage(ledgerId, balance, today),
    monthBills(ledgerId, today),
  ]);
  return { coverage: covered, bills };
}

async function personalData(workspace: Ledger, today: string) {
  const [month, variable, view, subs] = await Promise.all([
    monthToDate(workspace.id, today),
    variableByNow(workspace.id, today),
    workspace.savingsEnabled ? savingsView(workspace.id, today) : null,
    subscriptions(workspace.id, today),
  ]);
  return { month, variable, saving: view?.kind === "open" ? view : null, subscriptions: subs };
}

analyticsRoutes.get("/fragment/saldo-previst", async (c) => {
  const workspace = currentWorkspace(c);
  const { horitzo } = dashboardSchema.parse(c.req.query());
  const forecast = await buildForecast(workspace, horitzo);

  pushUrl(c, `/e/${workspace.code}${horitzo === 90 ? "" : `?horitzo=${horitzo}`}`);

  return fragment(c, ExpectedBalance({ code: workspace.code, forecast }));
});

/** The money diagram of an espai for expenses, with another way out open. */
analyticsRoutes.get("/fragment/diners", async (c) => {
  const { id, code, name } = currentWorkspace(c);
  const choice = flowSchema.parse(c.req.query());
  pushUrl(
    c,
    `/e/${code}${choice.outlet === null ? "" : `?sortida=${encodeURIComponent(choice.outlet)}`}`,
  );
  // The balance only sets the cushion, which this card does not show.
  const covered = await coverage(id, "0.00", todayLocal());
  return fragment(c, CoverageCard({ code, name, coverage: covered, choice }));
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

async function reportData(workspace: Ledger, query: Record<string, string>) {
  const ledgerId = workspace.id;
  const choice = flowSchema.parse(query);
  const today = todayLocal();
  const filters = reportFiltersSchema.parse(query);
  const [des, to] = reportRange(filters, today);
  const open = openMonth(filters, today);

  const [closedMonths, expensesPerCategory, incomeByCategory, merchantList, transfers, flow] =
    await Promise.all([
      monthlySeries([ledgerId], des, to),
      // No cut: each breakdown has to sum to Despeses.
      categoryBreakdown([ledgerId], des, to, true, Number.MAX_SAFE_INTEGER),
      categoryBreakdown([ledgerId], des, to, false),
      merchantBreakdown([ledgerId], des, to, Number.MAX_SAFE_INTEGER),
      leftOutTransfers([ledgerId], des, to),
      workspace.kind === "personal" ? moneyFlow(ledgerId, [des, to], choice.tags) : null,
    ]);

  return {
    filters,
    choice,
    flow: flow && { name: workspace.name, data: flow },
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
        : ReportsContent({ code, ...(await reportData(workspace, c.req.query())) });

  return page(
    c,
    await workspacePage(c, "Informes", ReportsPage({ code, tab, content }), { legacy: false }),
  );
});

analyticsRoutes.get("/informes/fragment/contingut", async (c) => {
  const workspace = currentWorkspace(c);
  const filters = reportFiltersSchema.parse(c.req.query());
  const choice = filters.tab ? undefined : flowSchema.parse(c.req.query());
  pushUrl(c, `/e/${workspace.code}/informes${reportFiltersToQuery(filters, choice)}`);

  return fragment(
    c,
    filters.tab
      ? await categoriesContent(c, filters)
      : ReportsContent({
          code: workspace.code,
          ...(await reportData(workspace, c.req.query())),
        }),
  );
});

// --- Forecast --------------------------------------------------------------

async function forecastData(c: Context) {
  const workspace = currentWorkspace(c);
  const { horitzo } = forecastSchema.parse(c.req.query());
  const [forecast, predictability, facts, recurrents] = await Promise.all([
    buildForecast(workspace, horitzo),
    workspacePredictability(workspace.id, todayLocal()),
    switcherFacts([workspace.id]),
    listSeries(workspace.id, { statuses: ["active"] }),
  ]);
  const account = facts.get(workspace.id);

  return {
    horitzo,
    props: {
      code: workspace.code,
      forecast,
      predictability,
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

async function predictabilityData(c: Context) {
  const workspace = currentWorkspace(c);
  const { mes } = predictabilitySchema.parse(c.req.query());
  const [result, recurrents] = await Promise.all([
    workspacePredictability(workspace.id, todayLocal()),
    listSeries(workspace.id, { statuses: ["active"] }),
  ]);
  const last = result.months.at(-1) ?? null;
  const selected = result.months.find(({ month }) => month === mes) ?? last;

  return {
    /** Without the month, the page opens on the last one. */
    query: selected === last ? "" : `?mes=${selected?.month ?? ""}`,
    props: {
      code: workspace.code,
      result,
      selected,
      movements: await Promise.all(
        (selected?.causes ?? []).map(({ id }) => transactionInWorkspace(id, workspace.id)),
      ),
      recurrents: recurrents.length,
    },
  };
}

analyticsRoutes.get("/previsio/previsibilitat", async (c) => {
  const { props } = await predictabilityData(c);

  return page(
    c,
    await workspacePage(c, "Previsibilitat", PredictabilityContent(props), { legacy: false }),
  );
});

analyticsRoutes.get("/previsio/previsibilitat/fragment/mes", async (c) => {
  const { query, props } = await predictabilityData(c);

  pushUrl(c, `/e/${props.code}/previsio/previsibilitat${query}`);

  return fragment(c, PredictabilityContent(props));
});
