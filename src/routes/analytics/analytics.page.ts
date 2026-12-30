/**
 * Dashboard, reports and forecast.
 */

import { html, raw } from "hono/html";

import { Amount, CategoryChip, Icon, Kpi, PageHead, Tabs } from "../../components/ui.ts";
import type { Html } from "../../lib/html.ts";
import {
  balance,
  estimate,
  money,
  monthName,
  onDay,
  rounded,
  shortDate,
  shortMonth,
} from "../../lib/format.ts";
import type { TagSummary } from "../../services/tags.ts";
import { money as decimal } from "../../lib/money.ts";
import { addDays, daysBetween, formatMonth } from "../../lib/time.ts";
import type { BalancePoint, MonthlyBalanceChanges } from "../../services/balances.ts";
import type { Forecast } from "../../services/forecast.ts";
import {
  type IncomeAndExpenses,
  type MonthlyPoint,
  type PeriodFigures,
  type CategoryPart,
  type MerchantPart,
  type LeftOutTransfer,
  type LeftOutTransfers,
} from "../../services/reports.ts";
import {
  CategoryChart,
  MerchantChart,
  MonthlyChart,
  ForecastChart,
  BalanceChart,
  CategoriesTable,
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

    ${MonthlyChart(monthly)}

    <div class="dues-columnes">
      ${CategoryChart(categories)}
      ${BalanceChart(balances, balanceChanges)}
    </div>
  ` as Html;
}

export interface ReportsPageProps {
  code: string;
  filters: ReportFilters;
  figures: PeriodFigures;
  /** First and last day the totals cover. */
  range: [string, string];
  monthly: MonthlyPoint[];
  expensesPerCategory: CategoryPart[];
  incomeByCategory: CategoryPart[];
  merchantList: MerchantPart[];
  transfers: LeftOutTransfers;
  /** `YYYY-MM` of the open month, when the preset leaves it out of the totals. */
  openMonth: string | null;
  tab?: "resum" | "categories" | "etiquetes";
  tags?: TagSummary[];
}

export function ReportsPage(props: ReportsPageProps): Html {
  const {
    code,
    filters,
    figures,
    range,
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

    ${
      tab === "etiquetes"
        ? ""
        : ReportsContent({
            code,
            filters,
            figures,
            range,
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
  figures: PeriodFigures;
  range: [string, string];
  monthly: MonthlyPoint[];
  expensesPerCategory: CategoryPart[];
  incomeByCategory: CategoryPart[];
  merchantList: MerchantPart[];
  transfers: LeftOutTransfers;
  openMonth: string | null;
}

const PRESETS = [
  { label: "3 mesos", filters: { criterion: "mesos", months: 3 } },
  { label: "12 mesos", filters: { criterion: "mesos", months: 12 } },
  { label: "Aquest any", filters: { criterion: "any", months: 12 } },
] as const;

/** The period buttons. Choosing «Tria» is what shows the two dates. */
function PeriodPicker(code: string, filters: ReportFilters): Html {
  const link = (next: Pick<ReportFilters, "criterion" | "months">) => {
    const q = reportFiltersToQuery({ des: null, to: null, ...next }).replaceAll("&", "&amp;");
    return `hx-get="/e/${code}/informes/fragment/contingut${q}" href="/e/${code}/informes${q}"`;
  };
  const isActive = (preset: (typeof PRESETS)[number]["filters"]) =>
    filters.criterion === preset.criterion &&
    (preset.criterion !== "mesos" || filters.months === preset.months);

  return html`<div class="informes-periode">
    <div class="seg" role="group" aria-label="Període">
      ${PRESETS.map(
        ({ label, filters: preset }) => html`<a
          ${raw(link(preset))}
          hx-target="#contingut-informes"
          hx-swap="outerHTML"
          class="${isActive(preset) ? "is-active" : ""}"
          aria-pressed="${isActive(preset) ? "true" : "false"}"
          >${label}</a
        >`,
      )}
      <a
        ${raw(link({ criterion: "dates", months: filters.months }))}
        hx-target="#contingut-informes"
        hx-swap="outerHTML"
        class="${filters.criterion === "dates" ? "is-active" : ""}"
        aria-pressed="${filters.criterion === "dates" ? "true" : "false"}"
        >${Icon("calendar", "sm")}Tria</a
      >
    </div>
    ${
      filters.criterion === "dates"
        ? html`<form
          class="informes-dates"
          hx-get="/e/${code}/informes/fragment/contingut"
          hx-target="#contingut-informes"
          hx-swap="outerHTML"
          hx-trigger="change"
        >
          <input type="hidden" name="criteri" value="dates" />
          <label class="camp camp-linia camp-estret">
            <span class="camp-etiqueta">Des de</span>
            <input type="date" name="des" value="${filters.des ?? ""}" />
          </label>
          <label class="camp camp-linia camp-estret">
            <span class="camp-etiqueta">Fins a</span>
            <input type="date" name="fins" value="${filters.to ?? ""}" />
          </label>
        </form>`
        : ""
    }
  </div>` as Html;
}

function withYear(day: string): string {
  return `${shortDate(day)} ${day.slice(0, 4)}`;
}

/** What the totals cover, and what they leave out. */
function periodInWords(
  filters: ReportFilters,
  { months }: PeriodFigures,
  [from, to]: [string, string],
  openMonth: string | null,
): Html {
  const open = openMonth
    ? ` ${capitalized(monthName(`${openMonth}-01`))}, en curs, no entra als totals.`
    : "";
  if (filters.criterion === "dates") {
    return html`<b>${withYear(from)} – ${withYear(to)}</b> · els dies que has triat.` as Html;
  }
  if (months === 0) {
    return html`Encara no hi ha cap mes complet aquest any.${open}` as Html;
  }
  return html`<b>${shortMonth(from)} – ${shortMonth(to)}</b> ·
    ${months === 1 ? "1 mes complet" : `${String(months)} mesos complets`}.${open}` as Html;
}

/** Ingressos, Despeses, Estalvi and Taxa d'estalvi. Resultat is not here. */
function PeriodTotals(f: PeriodFigures): Html {
  const spent = decimal(f.expenses).negated().toFixed(2);
  return html`<section class="card informes-xifres" aria-label="Totals del període">
    ${Figure("Ingressos", Amount(f.income), `${rounded(decimal(f.income).dividedBy(f.months || 1))} de mitjana al mes`)}
    ${Figure(
      "Despeses",
      Amount(spent),
      `Fixes ${rounded(f.fixedExpenses)} · variables ${rounded(f.variableExpenses)}`,
    )}
    ${Figure("Estalvi", Amount(f.saving), `${rounded(f.savingPerMonth)} de mitjana al mes`)}
    ${Figure(
      "Taxa d'estalvi",
      f.savingRate === null ? "—" : `${String(f.savingRate)} %`,
      "de cada euro que entra",
    )}
  </section>` as Html;
}

/** Where the money went, naming only the accounts this espai holds. */
function transferRoute({ movement, toAccount }: LeftOutTransfer): string {
  const account = movement.accountName ?? "un compte";
  if (toAccount !== null) return `De ${account} a ${toAccount}`;
  return decimal(movement.amount).isNegative() ? `Surt de ${account}` : `Entra a ${account}`;
}

/** What the totals leave out for being a transfer, and the movements that add up to it. */
function TransfersNote({ amount, transfers }: LeftOutTransfers): Html | "" {
  if (transfers.length === 0) return "";
  return html`<details class="informes-traspassos">
    <summary class="notice is-info">
      ${Icon("transfer", "sm")}
      <span
        >${balance(amount)} de traspassos entre els teus comptes, fora dels totals.
        <span class="informes-mostra">Mostra'ls</span></span
      >
    </summary>
    <div class="card tbl-wrap">
      <table class="tbl" aria-label="Traspassos fora dels totals">
        <thead>
          <tr>
            <th>Dia</th>
            <th>Moviment</th>
            <th>Comptes</th>
            <th class="r">Import</th>
          </tr>
        </thead>
        <tbody>
          ${transfers.map(
            (transfer) => html`<tr>
              <td class="num">${withYear(transfer.movement.reportingDate)}</td>
              <td>${transfer.movement.merchantName ?? transfer.movement.description}</td>
              <td>${transferRoute(transfer)}</td>
              <td class="r">${Amount(transfer.amount, "balance")}</td>
            </tr>`,
          )}
        </tbody>
      </table>
    </div>
  </details>` as Html;
}

export function ReportsContent(props: ReportsContentProps): Html {
  const {
    code,
    filters,
    figures,
    range,
    monthly,
    expensesPerCategory,
    incomeByCategory,
    merchantList,
    transfers,
    openMonth,
  } = props;
  // Inside the swapped piece, so they follow the filters: what you download is
  // what you are looking at.
  const query = reportFiltersToQuery(filters);

  return html`<div id="contingut-informes">
    <div class="informes-barra">
      ${PeriodPicker(code, filters)}
      <p class="descarregues-linia">
        <a class="boto boto-discret" href="/e/${code}/informes/informe.xlsx${query}">Excel</a>
        <a class="boto boto-discret" href="/e/${code}/informes/informe.pdf${query}">PDF</a>
      </p>
    </div>

    <p class="t-body t-2">${periodInWords(filters, figures, range, openMonth)}</p>

    ${TransfersNote(transfers)} ${PeriodTotals(figures)}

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
  /** Where today's balance sits: one account's name, or how many there are. */
  accountLabel: string;
  /** Confirmed recurrents, for the tab. */
  recurrents: number;
  canConfigure: boolean;
}

const HORIZONS = [30, 90, 180];

export function ForecastPage(props: ForecastPageProps): Html {
  return ForecastContent(props);
}

/** The answer, in a sentence: whether the money reaches the next income. */
function forecastAnswer({ lowPoint, nextIncome, threshold }: Forecast): string {
  if (lowPoint === null) return "";
  const below = decimal(lowPoint.amount).lt(decimal(threshold));
  if (nextIncome === null) {
    return (
      `El punt més baix previst és d'uns ${rounded(lowPoint.amount)}, ` +
      `${onDay(lowPoint.day)}${below ? ", per sota del llindar" : ""}.`
    );
  }
  const payday = onDay(nextIncome.day, "del");
  return below
    ? `Abans de la nòmina ${payday} el saldo baixaria a uns ${rounded(lowPoint.amount)}, per sota del llindar.`
    : `Arribes a la nòmina ${payday} amb uns ${rounded(lowPoint.amount)} de marge.`;
}

/** A breach the answer above does not already name. */
function laterBreach({ firstOverdraft, firstOverdraftAmount, nextIncome }: Forecast) {
  if (firstOverdraft === null || nextIncome === null || firstOverdraft < nextIncome.day) {
    return "";
  }
  return html`<p class="avis-fort" role="alert">
    Més endavant, ${onDay(firstOverdraft)}, el saldo baixaria a uns
    ${rounded(firstOverdraftAmount ?? "0")}, per sota del llindar.
  </p>`;
}

/** `Kpi` with the smaller figure: four of these share a row. */
function Figure(label: string, value: unknown, sub: string): Html {
  return html`<div class="kpi">
    <span class="kpi-label">${label}</span>
    <span class="t-kpi-sm">${value}</span>
    <span class="kpi-sub">${sub}</span>
  </div>` as Html;
}

function Figures({ forecast, accountLabel }: ForecastPageProps): Html {
  const { lowPoint, nextIncome, horizonDays, range } = forecast;
  const today = forecast.points[0]?.day ?? "";

  const lowSub =
    lowPoint === null
      ? ""
      : nextIncome !== null && addDays(lowPoint.day, 1) === nextIncome.day
        ? `${shortDate(lowPoint.day)}, el dia abans de cobrar`
        : shortDate(lowPoint.day);
  const wait = nextIncome === null ? 0 : daysBetween(today, nextIncome.day);

  return html`<section class="card previsio-xifres" aria-label="Xifres clau">
    ${Figure("Saldo d'avui", balance(forecast.openingBalance), accountLabel)}
    ${Figure("Punt més baix", lowPoint === null ? "—" : estimate(lowPoint.amount), lowSub)}
    ${Figure(
      "Propera nòmina",
      nextIncome === null ? "—" : Amount(nextIncome.amount),
      nextIncome === null
        ? "Cap ingrés recurrent confirmat"
        : `${shortDate(nextIncome.day)} · ${wait === 1 ? "demà" : `d'aquí a ${wait} dies`}`,
    )}
    ${Figure(
      `D'aquí a ${horizonDays} dies`,
      estimate(forecast.finalBalance),
      `Rang: ${rounded(range.low)} – ${rounded(range.high)}`,
    )}
  </section>` as Html;
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The bills ahead, by month, each with the balance it leaves behind. */
function Upcoming({ code, forecast }: ForecastPageProps): Html {
  const months = Map.groupBy(forecast.events, (event) => event.day.slice(0, 7));

  return html`<section class="card previsio-rebuts">
    <div class="card-head">
      <h2 class="t-h2">Propers rebuts</h2>
      <a class="btn btn-ghost btn-sm" href="/e/${code}/previsio/recurrents"
        >Gestiona els recurrents</a
      >
    </div>
    ${
      months.size === 0
        ? html`<p class="card-pad t-caption">
          No hi ha cap rebut previst dins d'aquest horitzó.
        </p>`
        : html`<div class="tbl-wrap">
          <table class="tbl">
            <thead class="visualment-ocult">
              <tr>
                <th>Dia</th>
                <th>Rebut</th>
                <th>Categoria</th>
                <th>Import</th>
                <th>Saldo previst després</th>
              </tr>
            </thead>
            ${[...months].map(
              ([month, events], index) => html`<tbody>
                <tr class="day">
                  <th colspan="4" scope="rowgroup">${capitalized(formatMonth(month))}</th>
                  <th class="r">${index === 0 ? "Saldo després" : ""}</th>
                </tr>
                ${events.map(
                  (event) => html`<tr>
                    <td class="num previsio-dia">
                      <time datetime="${event.day}">${shortDate(event.day)}</time>
                    </td>
                    <td class="previsio-nom"><span class="m-name">${event.label}</span></td>
                    <td class="previsio-cat">
                      ${
                        event.categoryName
                          ? CategoryChip({
                              name: event.categoryName,
                              dot: event.categoryColor ?? undefined,
                            })
                          : ""
                      }
                    </td>
                    <td class="r previsio-import">${Amount(event.amount)}</td>
                    <td class="r num previsio-saldo">${balance(event.balanceAfter)}</td>
                  </tr>`,
                )}
              </tbody>`,
            )}
          </table>
        </div>`
    }
  </section>` as Html;
}

function CalcLine(label: string, amount: Html | string): Html {
  return html`<div class="previsio-compte"><span>${label}</span>${amount}</div>` as Html;
}

function Aside({ code, forecast, canConfigure }: ForecastPageProps): Html {
  const spent = decimal(forecast.habitualSpend).negated().toFixed(2);

  return html`<aside class="previsio-costat">
    <section class="card card-pad previsio-calcul">
      <h2 class="t-h3">Com es calcula</h2>
      ${CalcLine("Saldo d'avui", Amount(forecast.openingBalance, "balance"))}
      ${CalcLine("Rebuts i nòmines confirmats", Amount(forecast.confirmedTotal))}
      ${CalcLine(`Despesa habitual, ${forecast.horizonDays} dies`, Amount(spent))}
      <hr class="divider" />
      ${CalcLine(
        `D'aquí a ${forecast.horizonDays} dies`,
        Amount(forecast.finalBalance, "estimate"),
      )}
      <p class="t-caption">
        La despesa habitual és la mitjana diària dels moviments no recurrents dels últims 12
        mesos. El rang va de no tenir cap despesa variable a tenir-ne
        ${rounded(forecast.highDailySpend)} al dia.
      </p>
    </section>
    <section class="card card-pad previsio-llindar">
      <span class="sev sev-neutral">${Icon("alert", "sm")}</span>
      <div>
        <span class="t-small">Llindar de descobert: ${rounded(forecast.threshold)}</span>
        <span class="t-caption">T'avisem si la previsió hi baixa</span>
      </div>
      ${
        canConfigure
          ? html`<a class="btn btn-sm" href="/e/${code}/configuracio?seccio=avisos"
            >Canvia</a
          >`
          : ""
      }
    </section>
  </aside>` as Html;
}

export function ForecastContent(props: ForecastPageProps): Html {
  const { code, forecast, recurrents } = props;

  return html`<div id="previsio-contingut" class="previsio">
    ${PageHead({
      title: "Previsió",
      actions: html`<div class="seg" role="group" aria-label="Horitzó">
        ${HORIZONS.map(
          (days) => html`<button
            type="button"
            class="${days === forecast.horizonDays ? "is-active" : ""}"
            aria-pressed="${days === forecast.horizonDays ? "true" : "false"}"
            hx-get="/e/${code}/previsio/fragment/grafic?horitzo=${days}"
            hx-target="#previsio-contingut"
            hx-swap="outerHTML"
          >
            ${days} dies
          </button>`,
        )}
      </div>`,
    })}
    ${Tabs([
      { href: `/e/${code}/previsio`, label: "Saldo previst", active: true },
      {
        href: `/e/${code}/previsio/recurrents`,
        label: "Recurrents",
        count: recurrents,
      },
    ])}

    <div class="previsio-resposta">
      <p>${forecastAnswer(forecast)}</p>
      <p class="page-sub">
        Comptant els rebuts recurrents confirmats i la teva despesa habitual, uns
        ${rounded(forecast.dailySpend)} al dia.
      </p>
      ${laterBreach(forecast)}
    </div>

    ${Figures(props)} ${ForecastChart(forecast)}

    <div class="previsio-cos">${Upcoming(props)} ${Aside(props)}</div>
  </div>` as Html;
}
