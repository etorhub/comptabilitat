/**
 * Dashboard, reports and forecast.
 */

import { html } from "hono/html";

import type { Html } from "../../lib/html.ts";
import { formatMoney, money } from "../../lib/money.ts";
import { formatDate, formatMonth } from "../../lib/time.ts";
import type { BalancePoint, MonthlyBalanceChanges } from "../../services/balances.ts";
import type { Forecast } from "../../services/forecast.ts";
import {
  describeTransfers,
  type IncomeAndExpenses,
  type MonthlyPoint,
  type CategoryPart,
  type MerchantPart,
  type TransferSummary,
} from "../../services/reports.ts";
import {
  CategoryChart,
  MerchantChart,
  MonthlyChart,
  ForecastChart,
  BalanceChart,
  BriefCard,
  HeaderBalance,
  CategoriesTable,
  EventsTable,
  Stat,
  type Brief,
} from "./analytics.fragment.ts";
import { reportFiltersToQuery, type ReportFilters } from "./analytics.schema.ts";

export interface DashboardPageProps {
  code: string;
  workspaceName: string;
  workspaceColor: string;
  balance: string;
  balanceDate: string | null;
  currentMonth: IncomeAndExpenses;
  toReview: number;
  unclassified: number;
  activeAlerts: number;
  /** The alerts link only makes sense for installation administrators. */
  canSeeAlerts: boolean;
  monthly: MonthlyPoint[];
  categories: CategoryPart[];
  balances: BalancePoint[];
  balanceChanges: MonthlyBalanceChanges;
  /** The latest written brief, when the local model has written one. */
  brief: Brief | null;
  /** Whether the local model is on: without it there are no written reports. */
  briefsEnabled: boolean;
}

export function DashboardPage(props: DashboardPageProps): Html {
  const {
    code,
    workspaceName,
    workspaceColor,
    balance,
    balanceDate,
    currentMonth,
    toReview,
    unclassified,
    activeAlerts,
    canSeeAlerts,
    monthly,
    categories,
    balances,
    balanceChanges,
    brief,
    briefsEnabled,
  } = props;

  return html`
    <header class="capçalera">
      <h1>
        <span class="punt punt-gran" style="background:${workspaceColor}" aria-hidden="true"></span>
        ${workspaceName}
      </h1>
    </header>

    <div class="xifres">
      ${HeaderBalance({ balance, date: balanceDate })}
      ${Stat({
        tag: "Aquest mes",
        value: formatMoney(currentMonth.cleaned),
        to: currentMonth.cleaned.startsWith("-") ? "negatiu" : "positiu",
        detail: html`${formatMoney(currentMonth.income)} entren ·
        ${formatMoney(currentMonth.expenses)} surten`,
      })}
      ${Stat({
        tag: "Per revisar",
        value: String(toReview),
        href: `/e/${code}/moviments/revisio`,
        detail: unclassified > 0 ? `${unclassified} sense classificar` : "",
      })}
      ${Stat({
        tag: "Avisos",
        value: String(activeAlerts),
        href: canSeeAlerts ? `/e/${code}/avisos` : undefined,
      })}
    </div>

    ${BriefCard({ code, brief, enabled: briefsEnabled })} ${MonthlyChart(monthly)}

    <div class="dues-columnes">
      ${CategoryChart(categories)}
      ${BalanceChart(balances, balanceChanges)}
    </div>
  ` as Html;
}

export interface ReportsPageProps {
  code: string;
  /** The latest written brief, when the local model has written one. */
  brief: Brief | null;
  /** Whether the local model is on: without it there are no written reports. */
  briefsEnabled: boolean;
  filters: ReportFilters;
  totals: IncomeAndExpenses;
  monthly: MonthlyPoint[];
  expensesPerCategory: CategoryPart[];
  incomeByCategory: CategoryPart[];
  merchantList: MerchantPart[];
  transfers: TransferSummary;
  /** `YYYY-MM` of the open month, when the preset leaves it out of the totals. */
  openMonth: string | null;
}

export function ReportsPage(props: ReportsPageProps): Html {
  const {
    code,
    brief,
    briefsEnabled,
    filters,
    totals,
    monthly,
    expensesPerCategory,
    incomeByCategory,
    merchantList,
    transfers,
    openMonth,
  } = props;

  return html`
    <header class="capçalera">
      <h1>Informes</h1>
    </header>

    ${BriefCard({ code, brief, enabled: briefsEnabled })}

    <form
      class="filtres superficie targeta"
      hx-get="/e/${code}/informes/fragment/contingut"
      hx-target="#contingut-informes"
      hx-swap="outerHTML"
      hx-trigger="change"
    >
      <input type="hidden" name="criteri" value="${filters.criterion}" />
      <label class="camp camp-linia camp-estret">
        <span class="camp-etiqueta">Des de</span>
        <input
          type="date"
          name="des"
          value="${filters.criterion === "dates" ? (filters.des ?? "") : ""}"
          onchange="this.form.criteri.value='dates'; this.form.mesos.value='';"
        />
      </label>
      <label class="camp camp-linia camp-estret">
        <span class="camp-etiqueta">Fins a</span>
        <input
          type="date"
          name="fins"
          value="${filters.criterion === "dates" ? (filters.to ?? "") : ""}"
          onchange="this.form.criteri.value='dates'; this.form.mesos.value='';"
        />
      </label>
      <label class="camp camp-linia camp-estret">
        <span class="camp-etiqueta">Mesos</span>
        <select
          name="mesos"
          onchange="this.form.criteri.value='mesos'; this.form.des.value=''; this.form.fins.value='';"
        >
          <option value="" ${filters.criterion === "dates" ? "selected" : ""}></option>
          ${[6, 12, 24, 36].map(
            (m) =>
              html`<option
                value="${m}"
                ${filters.criterion === "mesos" && m === filters.months ? "selected" : ""}
              >
                ${m}
              </option>`,
          )}
        </select>
      </label>
    </form>

    ${ReportsContent({
      code,
      filters,
      totals,
      monthly,
      expensesPerCategory,
      incomeByCategory,
      merchantList,
      transfers,
      openMonth,
    })}
  ` as Html;
}

export interface ReportsContentProps {
  code: string;
  filters: ReportFilters;
  totals: IncomeAndExpenses;
  monthly: MonthlyPoint[];
  expensesPerCategory: CategoryPart[];
  incomeByCategory: CategoryPart[];
  merchantList: MerchantPart[];
  transfers: TransferSummary;
  openMonth: string | null;
}

export function ReportsContent(props: ReportsContentProps): Html {
  const {
    code,
    filters,
    totals,
    monthly,
    expensesPerCategory,
    incomeByCategory,
    merchantList,
    transfers,
    openMonth,
  } = props;
  const transferNote = describeTransfers(transfers);
  // Inside the swapped piece, so they follow the filters: what you download is
  // what you are looking at.
  const query = reportFiltersToQuery(filters);

  return html`<div id="contingut-informes">
    <p class="descarregues-linia">
      <a class="boto boto-discret" href="/e/${code}/informes/informe.xlsx${query}">Excel</a>
      <a class="boto boto-discret" href="/e/${code}/informes/informe.pdf${query}">PDF</a>
    </p>

    <div class="xifres">
      ${Stat({ tag: "Ingressos", value: formatMoney(totals.income), to: "positiu" })}
      ${Stat({ tag: "Despeses", value: formatMoney(totals.expenses), to: "negatiu" })}
      ${Stat({
        tag: "Resultat",
        value: formatMoney(totals.cleaned),
        to: totals.cleaned.startsWith("-") ? "negatiu" : "positiu",
      })}
    </div>

    ${transferNote ? html`<p class="text-suau">${transferNote}</p>` : ""}
    ${
      openMonth
        ? html`<p class="text-suau">
            ${formatMonth(openMonth)} encara no s'ha tancat: es veu al gràfic, però no entra als
            totals ni a la línia del resultat.
          </p>`
        : ""
    }

    ${MonthlyChart(monthly)} ${MerchantChart(merchantList)}

    <section class="superficie targeta">
      <h2>Despeses per categoria</h2>
      ${CategoriesTable(expensesPerCategory)}
    </section>

    <section class="superficie targeta">
      <h2>Ingressos per categoria</h2>
      ${CategoriesTable(incomeByCategory)}
    </section>
  </div>` as Html;
}

export interface ForecastPageProps {
  code: string;
  forecast: Forecast;
}

export function ForecastPage({ code, forecast }: ForecastPageProps): Html {
  return ForecastContent({ code, forecast });
}

function forecastOutlook(forecast: Forecast): string {
  const rate = `La despesa variable mitjana és ${formatMoney(forecast.dailySpend)} al dia.`;
  if (forecast.nextIncome !== null && forecast.lowPoint !== null) {
    return (
      `${rate} Abans de l'ingrés del ${formatDate(forecast.nextIncome.day)} ` +
      `(${formatMoney(forecast.nextIncome.amount)}), el punt més baix previst és ` +
      `${formatMoney(forecast.lowPoint.amount)} el ${formatDate(forecast.lowPoint.day)}.`
    );
  }
  if (forecast.lowPoint !== null) {
    return `${rate} El punt més baix previst és ${formatMoney(forecast.lowPoint.amount)} el ${formatDate(forecast.lowPoint.day)}.`;
  }
  return rate;
}

export function ForecastContent({
  code,
  forecast,
}: {
  code: string;
  forecast: Forecast;
}): Html {
  const last = forecast.points[forecast.points.length - 1];
  const finalBalance = last?.expected ?? forecast.openingBalance;
  const difference = money(finalBalance).minus(money(forecast.openingBalance));
  const differenceText = `${difference.isPositive() ? "+" : ""}${formatMoney(difference)}`;

  return html`<div id="previsio-contingut">
    <div class="dues-columnes previsio-cap">
      <div>
        <header class="capçalera">
          <h1>Previsió</h1>
          <p class="text-suau">
            Al saldo d'avui s'hi sumen els rebuts confirmats i s'hi resta la despesa
            variable mitjana dels darrers 12 mesos tancats. La línia optimista només
            compta els rebuts; la pessimista, un ritme de despesa més alt.
          </p>
          <p class="text-suau">${forecastOutlook(forecast)}</p>
        </header>

        ${
          forecast.firstOverdraft !== null
            ? html`<p class="avis-fort" role="alert">
              Amb aquest ritme, el saldo baixaria a
              <strong>${formatMoney(forecast.firstOverdraftAmount)}</strong> el
              <strong>${formatDate(forecast.firstOverdraft)}</strong>, per sota del
              llindar de ${formatMoney(forecast.threshold)}.
            </p>`
            : ""
        }

        <form
          class="filtres"
          hx-get="/e/${code}/previsio/fragment/grafic"
          hx-target="#previsio-contingut"
          hx-swap="outerHTML"
          hx-trigger="change"
        >
          <label class="camp camp-linia camp-estret">
            <span class="camp-etiqueta">Horitzo</span>
            <select name="horitzo">
              ${[30, 60, 90, 180].map(
                (d) =>
                  html`<option value="${d}" ${d === forecast.horizonDays ? "selected" : ""}>
                    ${d} dies
                  </option>`,
              )}
            </select>
          </label>
        </form>
      </div>

      <div class="xifres previsio-xifres">
        ${Stat({ tag: "Saldo d'avui", value: formatMoney(forecast.openingBalance) })}
        ${Stat({ tag: "Llindar de descobert", value: formatMoney(forecast.threshold) })}
        ${Stat({
          tag: `D'aquí a ${forecast.horizonDays} dies`,
          value: formatMoney(finalBalance),
          to: difference.isNegative() ? "negatiu" : difference.isPositive() ? "positiu" : "",
          detail: difference.isZero() ? "igual que avui" : `${differenceText} respecte d'avui`,
        })}
      </div>
    </div>

    ${ForecastChart(forecast)}

    <section class="superficie targeta">
      <h2>Rebuts previstos</h2>
      ${EventsTable(forecast)}
    </section>
  </div>` as Html;
}
