/**
 * Dashboard, reports and forecast.
 */

import { html } from "hono/html";

import { Kpi, PageHead, Tabs } from "../../components/ui.ts";
import type { Html } from "../../lib/html.ts";
import { balance, estimate, money, shortDate } from "../../lib/format.ts";
import type { TagSummary } from "../../services/tags.ts";
import { money as decimal } from "../../lib/money.ts";
import { formatMonth } from "../../lib/time.ts";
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
    balance: amount,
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
    ${PageHead({
      title: "Inici",
      sub: `A ${workspaceName} el saldo és ${balance(amount)}.`,
    })}

    <div class="xifres">
      ${Kpi({
        label: "Saldo",
        value: balance(amount),
        sub: balanceDate ? shortDate(balanceDate) : "",
      })}
      ${Kpi({
        label: "Aquest mes",
        value: money(currentMonth.cleaned),
        sub: html`${balance(currentMonth.income)} entren · ${balance(currentMonth.expenses)} surten`,
      })}
      ${Kpi({
        label: "Per revisar",
        value: html`<a href="/e/${code}/moviments?vista=revisar">${String(toReview)}</a>`,
        sub: unclassified > 0 ? `${String(unclassified)} sense classificar` : "",
      })}
      ${Kpi({
        label: "Avisos",
        value: canSeeAlerts
          ? html`<a href="/e/${code}/avisos">${String(activeAlerts)}</a>`
          : String(activeAlerts),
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
  tab?: "resum" | "categories" | "etiquetes";
  tags?: TagSummary[];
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

  const tab = props.tab ?? "resum";
  return html`
    ${PageHead({
      title: "Informes",
      sub: "El que s'ha gastat i el que ha entrat, sense els traspassos entre comptes propis.",
      actions: html`<a class="btn" href="/e/${code}/resums">Resums</a>`,
    })}
    ${Tabs([
      { href: `/e/${code}/informes`, label: "Resum", active: tab === "resum" },
      {
        href: `/e/${code}/informes?tab=categories`,
        label: "Categories",
        active: tab === "categories",
      },
      {
        href: `/e/${code}/informes?tab=etiquetes`,
        label: "Etiquetes",
        active: tab === "etiquetes",
      },
    ])}
    ${
      tab === "etiquetes"
        ? html`<ul class="list">
            ${(props.tags ?? []).map(
              (tag) => html`<li class="li">
                <a href="/e/${code}/etiquetes/${encodeURIComponent(tag.name)}">${tag.name}</a>
                <span class="t-caption">${String(tag.transactionCount)} moviments</span>
                ${money(tag.net)}
              </li>`,
            )}
            ${(props.tags ?? []).length === 0 ? html`<li>Encara no hi ha etiquetes.</li>` : ""}
          </ul>`
        : ""
    }

    ${BriefCard({ code, brief, enabled: briefsEnabled })}

    ${
      tab === "etiquetes"
        ? ""
        : html`<form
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
    </form>`
    }

    ${
      tab === "etiquetes"
        ? ""
        : ReportsContent({
            code,
            filters,
            totals,
            monthly,
            expensesPerCategory,
            incomeByCategory,
            merchantList,
            transfers,
            openMonth,
          })
    }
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
      ${Stat({ tag: "Ingressos", value: balance(totals.income), to: "positiu" })}
      ${Stat({ tag: "Despeses", value: balance(totals.expenses), to: "negatiu" })}
      ${Stat({
        tag: "Resultat",
        value: money(totals.cleaned),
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
  const rate = `La despesa variable mitjana és ${estimate(forecast.dailySpend)} al dia.`;
  if (forecast.nextIncome !== null && forecast.lowPoint !== null) {
    return (
      `${rate} Abans de l'ingrés del ${shortDate(forecast.nextIncome.day)} ` +
      `(${money(forecast.nextIncome.amount)}), el punt més baix previst és ` +
      `${estimate(forecast.lowPoint.amount)} el ${shortDate(forecast.lowPoint.day)}`
    );
  }
  if (forecast.lowPoint !== null) {
    return `${rate} El punt més baix previst és ${estimate(forecast.lowPoint.amount)} el ${shortDate(forecast.lowPoint.day)}`;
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
  const difference = decimal(finalBalance).minus(decimal(forecast.openingBalance));
  const differenceText = money(difference);

  return html`<div id="previsio-contingut">
    <div class="dues-columnes previsio-cap">
      <div>
        ${PageHead({
          title: "Previsió",
          sub: forecastOutlook(forecast),
          actions: html`<a class="btn" href="/e/${code}/previsio/recurrents">Recurrents</a>`,
        })}
        <p class="page-sub">
          Al saldo d'avui s'hi sumen els rebuts confirmats i s'hi resta la despesa
          variable mitjana dels darrers 12 mesos tancats.
        </p>

        ${
          forecast.firstOverdraft !== null
            ? html`<p class="avis-fort" role="alert">
              Amb aquest ritme, el saldo baixaria a
              <strong>${estimate(forecast.firstOverdraftAmount)}</strong> el
              <strong>${shortDate(forecast.firstOverdraft)}</strong>, per sota del
              llindar de ${balance(forecast.threshold)}.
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
        ${Stat({ tag: "Saldo d'avui", value: balance(forecast.openingBalance) })}
        ${Stat({ tag: "Llindar de descobert", value: balance(forecast.threshold) })}
        ${Stat({
          tag: `D'aquí a ${forecast.horizonDays} dies`,
          value: estimate(finalBalance),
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
