/**
 * Dashboard, reports and forecast.
 */

import { html, raw } from "hono/html";

import {
  Amount,
  CategoryChip,
  Icon,
  initialOf,
  Kpi,
  PageHead,
  safeColor,
  Tabs,
  type IconName,
} from "../../components/ui.ts";
import { PhoneEspai } from "../../components/layout.ts";
import { copy } from "../../copy.ts";
import type { Html } from "../../lib/html.ts";
import { categoryColor } from "../../lib/category-color.ts";
import {
  balance,
  dayHeader,
  estimate,
  greeting,
  monthName,
  onDay,
  recentDay,
  rounded,
  shortDate,
  shortMonth,
  syncedAt,
} from "../../lib/format.ts";
import { money as decimal } from "../../lib/money.ts";
import { addDays, daysBetween, formatMonth } from "../../lib/time.ts";
import type { Forecast } from "../../services/forecast.ts";
import type { EspaiOverview, PendingAlert } from "../../services/overview.ts";
import type { TransactionView } from "../../services/transactions.ts";
import {
  type MonthlyPoint,
  type MonthToDate,
  type PeriodFigures,
  type CategoryPart,
  type CategoryTrend,
  type CategoryTrends,
  type SpendPart,
  type TagReports,
  type LeftOutTransfer,
  type LeftOutTransfers,
} from "../../services/reports.ts";
import {
  MonthlyChart,
  ForecastChart,
  ForecastGraph,
  PartsTable,
  TagCard,
  TrendPanel,
  TrendTable,
} from "./analytics.fragment.ts";
import { reportFiltersToQuery, type ReportFilters } from "./analytics.schema.ts";

export interface DashboardPageProps {
  code: string;
  personName: string;
  today: string;
  syncedOn: Date | null;
  /** Only the espais this person can open. */
  espais: (EspaiOverview & { canReview: boolean })[];
  latest: TransactionView[];
  /** Avisos is a 404 for everybody else. */
  forecast: Forecast;
  month: MonthToDate;
}

/** An espai's card: how much it holds and whether it needs anything. */
function EspaiCard(espai: EspaiOverview, current: boolean): Html {
  return html`<a
    class="inici-espai${current ? " is-current" : ""}"
    href="/e/${espai.code}"
    ${current ? raw('aria-current="page"') : ""}
  >
    <span class="inici-espai-nom">
      <span class="dot dot-lg" style="background:${safeColor(espai.color) ?? ""}"></span>
      ${espai.name} ${current ? html`<span class="t-caption">Ara mateix</span>` : ""}
    </span>
    <span class="t-kpi-sm">${balance(espai.balance)}</span>
    <span class="inici-espai-estat">
      ${
        espai.toReview === 0
          ? html`<span class="pill pill-ok">${Icon("check")}Tot revisat</span>`
          : html`<span class="pill pill-info"
            >${Icon("inbox")}${String(espai.toReview)} per revisar</span
          >`
      }
      ${
        espai.riskDay === null
          ? ""
          : html`<span class="pill pill-neg"
            >${Icon("alert")}Risc ${shortDate(espai.riskDay)}</span
          >`
      }
    </span>
  </a>` as Html;
}

interface Todo {
  icon: IconName;
  tone: "info" | "warn" | "neg";
  title: string;
  detail: string;
  href: string;
  action: string;
}

function alertTodo(code: string, alert: PendingAlert): Todo {
  const base = { href: `/e/${code}/avisos`, action: "Mira", detail: "" };
  if (alert.type === "projected_overdraft") {
    return {
      ...base,
      icon: "alert",
      tone: "neg",
      title: alert.day ? `Possible descobert ${onDay(alert.day)}` : alert.title,
      detail: alert.amount ? `baixaria a ${balance(alert.amount)}` : "",
    };
  }
  if (alert.type === "recurring_missing") {
    return {
      ...base,
      icon: "clock",
      tone: "warn",
      title: alert.count === 1 ? alert.title : `${alert.count} rebuts no han arribat`,
      detail: alert.day ? `des ${onDay(alert.day, "del")}` : "",
    };
  }
  return {
    ...base,
    icon: "bell",
    tone: "warn",
    title: alert.count === 1 ? alert.title : `${alert.title}, i ${alert.count - 1} més`,
  };
}

function todosOf(espai: DashboardPageProps["espais"][number]): Todo[] {
  const review: Todo = {
    icon: "inbox",
    tone: "info",
    title: `${espai.toReview} ${espai.toReview === 1 ? "moviment" : "moviments"} per revisar`,
    detail:
      espai.reviewMerchants === 0
        ? ""
        : `${espai.reviewMerchants} ${espai.reviewMerchants === 1 ? "comerç" : "comerços"}`,
    href: `/e/${espai.code}/moviments?vista=revisar`,
    action: "Revisa",
  };
  return [
    ...(espai.toReview > 0 && espai.canReview ? [review] : []),
    ...espai.alerts.map((alert) => alertTodo(espai.code, alert)),
  ];
}

function PendingEverywhere(espais: DashboardPageProps["espais"]): Html {
  const items = espais.flatMap((espai) => todosOf(espai).map((todo) => ({ espai, todo })));

  return html`<section class="card inici-tot-pendent">
    <div class="card-head">
      <h2 class="t-h2">Pendent</h2>
      <span class="t-caption">a tots els espais</span>
    </div>
    ${
      items.length === 0
        ? html`<p class="card-pad t-caption">No hi ha res pendent.</p>`
        : html`<ul class="inici-llista">
          ${items.map(
            ({ espai, todo }) => html`<li class="li">
              <span class="sev sev-${todo.tone}">${Icon(todo.icon)}</span>
              <div class="m-body">
                <span class="inici-pendent">${todo.title}</span>
                <span class="m-meta">
                  <span class="dot" style="background:${safeColor(espai.color) ?? ""}"></span>
                  ${espai.name}${todo.detail ? ` · ${todo.detail}` : ""}
                </span>
              </div>
              <a
                class="btn btn-sm"
                href="${todo.href}"
                aria-label="${todo.action}: ${todo.title}, ${espai.name}"
                ><span class="nomes-gran">${todo.action}</span
                ><span class="nomes-mobil">${Icon("chev-right", "sm")}</span></a
              >
            </li>`,
          )}
        </ul>`
    }
  </section>` as Html;
}

function LatestMovements(code: string, latest: TransactionView[], today: string): Html {
  const day = (value: string) => {
    const label = recentDay(value, today);
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  return html`<section class="card nomes-gran">
    <div class="card-head">
      <h2 class="t-h2">Últims moviments</h2>
      <a class="btn btn-ghost btn-sm" href="/e/${code}/moviments"
        >Tots${Icon("arrow-right", "sm")}</a
      >
    </div>
    ${
      latest.length === 0
        ? html`<p class="card-pad t-caption">Encara no hi ha cap moviment.</p>`
        : html`<ul class="inici-llista">
          ${latest.map((movement) => {
            const name = movement.merchantName ?? movement.description;
            const meta = [
              day(movement.bookingDate),
              movement.categoryName ?? "Sense classificar",
              ...(movement.last4 ? [`·${movement.last4}`] : []),
            ];
            return html`<li class="li">
              <span class="av" aria-hidden="true">${initialOf(name)}</span>
              <div class="m-body">
                <span class="m-name">${name}</span>
                <span class="m-meta">${meta.join(" · ")}</span>
              </div>
              ${Amount(movement.amount)}
            </li>`;
          })}
        </ul>`
    }
  </section>` as Html;
}

const HOME_HORIZONS = [30, 90];

const smallFigure = (label: string, value: Html | string) =>
  html`<div class="kpi"><span class="kpi-label">${label}</span>${value}</div>`;

const spendLegend = (label: string, amount: string, token: string) =>
  html`<span
    ><span class="dot" style="background:var(${token})"></span>${label}
    <span class="num t-2">${balance(amount)}</span></span
  >`;

/** Previsió in one card: its sentence, its drawing and its four figures. */
export function ExpectedBalance({
  code,
  forecast,
}: Pick<DashboardPageProps, "code" | "forecast">): Html {
  const { horizonDays, lowPoint, nextIncome } = forecast;
  const answer = forecastAnswer(forecast);

  return html`<section class="card" id="saldo-previst">
    <div class="card-head">
      <h2 class="t-h2">Saldo previst</h2>
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Horitzó">
          ${HOME_HORIZONS.map(
            (days) => html`<button
              type="button"
              class="${days === horizonDays ? "is-active" : ""}"
              aria-pressed="${days === horizonDays ? "true" : "false"}"
              hx-get="/e/${code}/fragment/saldo-previst?horitzo=${days}"
              hx-target="#saldo-previst"
              hx-swap="outerHTML"
            >
              ${days} dies
            </button>`,
          )}
        </div>
        <a
          class="btn btn-ghost btn-sm"
          href="/e/${code}/previsio${horizonDays === 90 ? "" : `?horitzo=${horizonDays}`}"
          ><span class="nomes-gran">Obre</span
          ><span class="nomes-mobil">Veure la previsió</span>${Icon("arrow-right", "sm")}</a
        >
      </div>
    </div>
    <div class="card-pad inici-previsio">
      ${answer ? html`<p>${answer}</p>` : ""} ${laterBreach(forecast)}
      ${ForecastGraph(forecast, 230)}
    </div>
    <div class="card-foot inici-xifres">
      ${smallFigure("Saldo d'avui", Amount(forecast.openingBalance, "balance"))}
      ${
        lowPoint
          ? smallFigure(
              `Punt més baix · ${shortDate(lowPoint.day)}`,
              Amount(lowPoint.amount, "estimate"),
            )
          : ""
      }
      ${
        nextIncome
          ? smallFigure(
              `Propera nòmina · ${shortDate(nextIncome.day)}`,
              Amount(nextIncome.amount),
            )
          : ""
      }
      ${smallFigure(`D'aquí a ${horizonDays} dies`, Amount(forecast.finalBalance, "estimate"))}
    </div>
  </section>` as Html;
}

const TOP_CATEGORIES = 5;

/** The top categories, and the others in one line that says how many they are. */
function topCategories(parts: CategoryPart[]) {
  // One left over is named: «1 més» would take the same line and say less.
  const shown = parts.length === TOP_CATEGORIES + 1 ? parts.length : TOP_CATEGORIES;
  const rest = parts.slice(shown);
  const amount = rest.reduce((acc, part) => acc.plus(decimal(part.amount)), decimal("0"));
  return [
    ...parts.slice(0, shown).map((part) => ({ ...part, name: part.categoryName })),
    ...(rest.length > 0
      ? [{ name: `${rest.length} més`, color: null, amount: amount.toFixed(2) }]
      : []),
  ];
}

function MonthSoFar({ code, month }: Pick<DashboardPageProps, "code" | "month">): Html {
  const [first, today] = month.range;
  const spent = decimal(month.expenses);
  const lines = topCategories(month.categories);
  const longest = Math.max(1, ...lines.map((line) => decimal(line.amount).toNumber()));
  const share = (amount: string) =>
    spent.isZero() ? "0" : decimal(amount).dividedBy(spent).times(100).toFixed(1);

  return html`<section class="card inici-aquest-mes">
    <div class="card-head">
      <h2 class="t-h2">${capitalized(monthName(first))}, fins avui</h2>
      <a
        class="btn btn-ghost btn-sm"
        href="/e/${code}/informes?criteri=dates&amp;des=${first}&amp;fins=${today}"
        >Informes${Icon("arrow-right", "sm")}</a
      >
    </div>
    <div class="card-pad inici-mes">
      <div>
        ${Kpi({
          label: "Has gastat",
          value: balance(month.expenses),
          sub: html`Mitjana mensual: <span class="num">${balance(month.monthlyAverage)}</span>`,
        })}
        <div class="inici-repartiment" aria-hidden="true">
          <span
            style="width:${share(month.fixedExpenses)}%;background:var(--chart-fixed)"
          ></span>
          <span
            style="width:${share(month.variableExpenses)}%;background:var(--chart-variable)"
          ></span>
        </div>
        <div class="inici-fixes t-caption">
          ${spendLegend("Fixes", month.fixedExpenses, "--chart-fixed")}
          ${spendLegend("Variables", month.variableExpenses, "--chart-variable")}
        </div>
      </div>
      ${
        lines.length === 0
          ? html`<p class="t-caption">Encara no hi ha cap despesa aquest mes.</p>`
          : html`<ul>
            ${lines.map(
              (line) => html`<li>
                <span class="t-small"
                  ><span class="dot" style="background:${categoryColor(line.color)}"></span
                  >${line.name}</span
                >
                <div class="bar" aria-hidden="true">
                  <span
                    style="width:${String(Math.round((decimal(line.amount).toNumber() / longest) * 100))}%;background:${categoryColor(line.color)}"
                  ></span>
                </div>
                <span class="amt t-small">${balance(line.amount)}</span>
              </li>`,
            )}
          </ul>`
      }
    </div>
  </section>` as Html;
}

function NextBills({ code, forecast }: Pick<DashboardPageProps, "code" | "forecast">): Html {
  const next = forecast.events.slice(0, 4);

  return html`<section class="card nomes-gran">
    <div class="card-head">
      <h2 class="t-h2">Propers rebuts</h2>
      <a class="btn btn-ghost btn-sm" href="/e/${code}/previsio">Tots</a>
    </div>
    ${
      next.length === 0
        ? html`<p class="card-pad t-caption">No hi ha cap rebut previst.</p>`
        : html`<ul class="inici-llista">
          ${next.map(
            (event) => html`<li class="li">
              <div class="m-body">
                <span class="m-name">${event.label}</span>
                <span class="m-meta"
                  >${[shortDate(event.day), event.categoryName].filter(Boolean).join(" · ")}</span
                >
              </div>
              ${Amount(event.amount)}
            </li>`,
          )}
        </ul>`
    }
  </section>` as Html;
}

export function DashboardPage(props: DashboardPageProps): Html {
  const { code, personName, today, syncedOn, espais, latest, forecast, month } = props;
  const firstName = personName.trim().split(/\s+/)[0] ?? "";
  const here = espais.find((espai) => espai.code === code);

  return html`
    <div class="inici-mobil nomes-mobil">
      ${here ? PhoneEspai(here) : ""}
      <a class="btn btn-ghost btn-icon" href="/e/${code}/moviments?cerca=" data-cerca aria-label="Cerca"
        >${Icon("search")}</a
      >
      <a class="btn btn-ghost btn-icon" href="/e/${code}/avisos" aria-label="${copy.avisos}"
        >${Icon("bell")}</a
      >
    </div>
    <div class="page-head inici-cap">
      <div class="inici-salutacio">
        <span class="t-small t-muted">${dayHeader(today)}</span>
        <h1 class="page-title">${greeting()}${firstName ? `, ${firstName}` : ""}</h1>
      </div>
      ${
        syncedOn
          ? html`<span class="t-small t-muted inici-sincronitzat"
            >${Icon("refresh", "sm")}Sincronitzat ${syncedAt(syncedOn)}</span
          >`
          : ""
      }
    </div>

    <section class="inici-espais nomes-gran" aria-label="Els teus espais">
      ${espais.map((espai) => EspaiCard(espai, espai.code === code))}
    </section>

    <div class="inici-cos">
      <div>
        ${ExpectedBalance({ code, forecast })} ${MonthSoFar({ code, month })}
        ${LatestMovements(code, latest, today)}
      </div>
      <div>${PendingEverywhere(espais)} ${NextBills({ code, forecast })}</div>
    </div>
  ` as Html;
}

export interface ReportsPageProps {
  code: string;
  tab: "resum" | "categories" | "etiquetes";
  content: Html;
}

export function ReportsPage({ code, tab, content }: ReportsPageProps): Html {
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
    ${content}
  ` as Html;
}

export interface ReportsContentProps {
  code: string;
  filters: ReportFilters;
  figures: PeriodFigures;
  /** First and last day the totals cover. */
  range: [string, string];
  monthly: MonthlyPoint[];
  expensesPerCategory: CategoryPart[];
  expensesPerMerchant: SpendPart[];
  incomeByCategory: CategoryPart[];
  transfers: LeftOutTransfers;
  /** `YYYY-MM` of the open month, when the preset leaves it out of the totals. */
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
    const q = reportFiltersToQuery({
      ...filters,
      des: null,
      to: null,
      ...next,
    }).replaceAll("&", "&amp;");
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
          <input type="hidden" name="desglos" value="${filters.breakdown}" />
          ${
            filters.tab
              ? html`<input type="hidden" name="tab" value="${filters.tab}" />
                  <input type="hidden" name="sentit" value="${filters.direction}" />`
              : ""
          }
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
      <table class="tbl taula-blocs" aria-label="Traspassos fora dels totals">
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

/** The period and the downloads, on both tabs that have them. */
function ReportBar(code: string, filters: ReportFilters): Html {
  // Inside the swapped piece, so they follow the filters: what you download is
  // what you are looking at.
  const query = reportFiltersToQuery({ ...filters, tab: null });
  return html`<div class="informes-barra">
    ${PeriodPicker(code, filters)}
    <p class="descarregues-linia">
      <a class="boto boto-discret" href="/e/${code}/informes/informe.xlsx${query}">Excel</a>
      <a class="boto boto-discret" href="/e/${code}/informes/informe.pdf${query}">PDF</a>
    </p>
  </div>` as Html;
}

export function ReportsContent(props: ReportsContentProps): Html {
  const {
    code,
    filters,
    figures,
    range,
    monthly,
    expensesPerCategory,
    expensesPerMerchant,
    incomeByCategory,
    transfers,
    openMonth,
  } = props;

  return html`<div id="contingut-informes">
    ${ReportBar(code, filters)}

    <p class="t-body t-2">${periodInWords(filters, figures, range, openMonth)}</p>

    ${TransfersNote(transfers)} ${PeriodTotals(figures)}

    ${MonthlyChart(monthly)}
    ${SpendBreakdown({ code, filters, expensesPerCategory, expensesPerMerchant })}

    <section class="card">
      <div class="card-head"><h2 class="t-h2">Ingressos per categoria</h2></div>
      ${PartsTable("Categoria", categoryParts(incomeByCategory), "Encara no hi ha ingressos en aquest període.")}
    </section>
  </div>` as Html;
}

function categoryParts(parts: CategoryPart[]): SpendPart[] {
  return parts.map((part) => ({ ...part, name: part.categoryName }));
}

/** «On va la despesa»: one module, by categoria or by comerç. */
function SpendBreakdown({
  code,
  filters,
  expensesPerCategory,
  expensesPerMerchant,
}: Pick<
  ReportsContentProps,
  "code" | "filters" | "expensesPerCategory" | "expensesPerMerchant"
>): Html {
  const byMerchant = filters.breakdown === "comerc";
  const toggle = (breakdown: ReportFilters["breakdown"], label: string) => {
    const query = reportFiltersToQuery({ ...filters, breakdown });
    const active = filters.breakdown === breakdown;
    return html`<a
      href="/e/${code}/informes${query}"
      hx-get="/e/${code}/informes/fragment/contingut${query}"
      hx-target="#contingut-informes"
      hx-swap="outerHTML"
      class="${active ? "is-active" : ""}"
      aria-pressed="${active ? "true" : "false"}"
      >${label}</a
    >`;
  };

  return html`<section class="card">
    <div class="card-head">
      <h2 class="t-h2">On va la despesa</h2>
      <div class="seg" role="group" aria-label="Desglossament">
        ${toggle("categoria", "Categoria")} ${toggle("comerc", "Comerç")}
      </div>
    </div>
    ${PartsTable(
      byMerchant ? "Comerç" : "Categoria",
      byMerchant ? expensesPerMerchant : categoryParts(expensesPerCategory),
      "Encara no hi ha despeses en aquest període.",
    )}
  </section>` as Html;
}

export interface CategoriesContentProps {
  code: string;
  filters: ReportFilters;
  range: [string, string];
  openMonth: string | null;
  trends: CategoryTrends;
}

/** What the change is measured against, after «comparat amb» or «mitjana». */
function previousInWords(filters: ReportFilters, [from, to]: [string, string]) {
  if (filters.criterion === "any") return "els mateixos mesos de l'any passat";
  const [n, one, many] =
    filters.criterion === "mesos"
      ? [filters.months, "el mes anterior", "mesos anteriors"]
      : [daysBetween(from, to) + 1, "el dia anterior", "dies anteriors"];
  return n === 1 ? one : `els ${String(n)} ${many}`;
}

/** The answer of the tab: what grew the most, or that nothing did. */
function trendSentence(categories: CategoryTrend[], riser: CategoryTrend | undefined): string {
  if (riser) {
    return `${riser.name} és el que més ha pujat: ${balance(riser.change)} més cada mes.`;
  }
  const [top] = categories;
  if (top && top.change === null) {
    return `${top.name} és el que més pesa: ${balance(top.perMonth)} cada mes.`;
  }
  return "Cap categoria ha pujat.";
}

/**
 * Informes › Categories: what changed, not how it splits (Resum has that).
 *
 * The category in the address opens its panel. Without one the panel shows the
 * one that grew the most, and a phone, where the panel is a screen of its own,
 * shows the list.
 */
export function CategoriesContent(props: CategoriesContentProps): Html {
  const { code, filters, range, openMonth, trends } = props;
  const { categories } = trends;
  const link = (next: Partial<ReportFilters>) =>
    `/e/${code}/informes${reportFiltersToQuery({ ...filters, ...next })}`;
  const toggle = (direction: ReportFilters["direction"], label: string) => {
    const active = filters.direction === direction;
    return html`<a
      href="${link({ direction, category: null })}"
      class="${active ? "is-active" : ""}"
      aria-pressed="${active ? "true" : "false"}"
      >${label}</a
    >`;
  };

  const [riser] = categories
    .filter((category) => category.change !== null && decimal(category.change).isPositive())
    .filter((category) => !decimal(category.change).isZero())
    .toSorted((a, b) => decimal(b.change).comparedTo(decimal(a.change)));
  const chosen = categories.find((category) => (category.id ?? 0) === filters.category);
  const open = chosen ?? riser ?? categories[0];
  const compared = previousInWords(filters, range);
  const months =
    filters.criterion === "dates"
      ? `${withYear(range[0])} – ${withYear(range[1])}`
      : `${capitalized(shortMonth(range[0]))} – ${shortMonth(range[1])}`;

  return html`<div id="contingut-informes" class="${chosen ? "is-triada" : ""}">
    ${ReportBar(code, filters)}
    <div class="tendencia-cap">
      <div>
        ${open ? html`<p class="t-h2">${trendSentence(categories, riser)}</p>` : ""}
        <p class="t-body t-2">
          ${trends.months.length === 0 ? "Encara no hi ha cap mes complet aquest any." : html`<b>${months}</b>`}${
            !open
              ? "."
              : trends.change === null
                ? ". Encara no hi ha prou historial per comparar-ho amb el d'abans."
                : `, comparat amb ${compared}.`
          }${
            openMonth
              ? ` ${capitalized(monthName(`${openMonth}-01`))}, en curs, no hi entra.`
              : ""
          }
        </p>
      </div>
      <div class="seg" role="group" aria-label="Què es mira">
        ${toggle("despeses", "Despeses")} ${toggle("ingressos", "Ingressos")}
      </div>
    </div>
    ${
      open === undefined
        ? html`<div class="empty">
            <p class="t-h3">
              No hi ha ${filters.direction === "despeses" ? "despeses" : "ingressos"} en aquest
              període.
            </p>
          </div>`
        : html`<div class="tendencia">
            ${TrendTable({
              trends,
              open,
              riser: filters.direction === "despeses" ? riser : undefined,
              href: (category) => link({ category: category.id ?? 0 }),
            })}
            ${TrendPanel({
              category: open,
              months: trends.months,
              compared,
              back: link({ category: null }),
              movements: movementsOf(code, open, filters.direction, range),
            })}
          </div>`
    }
  </div>` as Html;
}

/** The movements behind a category, in Moviments. */
function movementsOf(
  code: string,
  category: CategoryTrend,
  direction: ReportFilters["direction"],
  [from, to]: [string, string],
): string {
  const query = new URLSearchParams({ des: from, fins: to, sentit: direction });
  if (category.id === null) query.set("sense_classificar", "1");
  else query.set("categoria", String(category.id));
  return `/e/${code}/moviments?${query.toString()}`;
}

export interface TagsReportProps extends TagReports {
  code: string;
  /** Whether Configuració, where tags are managed, opens for this person. */
  canManage: boolean;
  canRemove: boolean;
  /** Tags whose suggestion has been answered with «Mantén-la». */
  kept: string[];
}

export function TagsReport(props: TagsReportProps): Html {
  const { code, tags, expenses, canManage, canRemove, kept } = props;
  if (tags.length === 0) {
    return html`<div class="empty">
      <p class="t-h3">Encara no hi ha cap etiqueta</p>
      <p class="page-sub">
        Una etiqueta és un projecte: compta moviments de qualsevol categoria. Les etiquetes
        s'afegeixen des de Moviments.
      </p>
      <a class="btn btn-sm" href="/e/${code}/moviments">Obre Moviments</a>
    </div>` as Html;
  }

  return html`<div class="etiquetes-resum">
      <div>
        <h2>
          ${tags.length === 1 ? "1 etiqueta suma" : `${String(tags.length)} etiquetes sumen`}
          <span class="num">${balance(expenses)}</span> de despesa
        </h2>
        <p class="t-body t-muted">
          Cada etiqueta és un projecte: compta moviments de qualsevol categoria. Les etiquetes
          s'afegeixen des de Moviments.
        </p>
      </div>
      ${
        canManage
          ? html`<a class="btn btn-ghost btn-sm" href="/e/${code}/configuracio?seccio=etiquetes"
            >${Icon("sliders", "sm")}Gestiona les etiquetes</a
          >`
          : ""
      }
    </div>
    <div class="etiquetes-targetes">
      ${tags.map((tag) => TagCard({ code, tag, canRemove, kept }))}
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
                  <th class="r nomes-gran">${index === 0 ? "Saldo després" : ""}</th>
                </tr>
                ${events.map(
                  (event) => html`<tr>
                    <td class="num previsio-dia">
                      <time datetime="${event.day}">${shortDate(event.day)}</time>
                    </td>
                    <td class="previsio-nom">
                      ${
                        event.utilityId === null
                          ? html`<span class="m-name">${event.label}</span>`
                          : html`<a
                              class="m-name"
                              href="/e/${code}/subministraments/${String(event.utilityId)}"
                              >${event.label}</a
                            >`
                      }
                    </td>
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
                    <td class="r num previsio-saldo">
                      <span class="nomes-mobil">després:</span> ${balance(event.balanceAfter)}
                    </td>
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
      ${CalcLine("Rebuts i nòmines previstos", Amount(forecast.confirmedTotal))}
      ${CalcLine(`Despesa habitual, ${forecast.horizonDays} dies`, Amount(spent))}
      <hr class="divider" />
      ${CalcLine(
        `D'aquí a ${forecast.horizonDays} dies`,
        Amount(forecast.finalBalance, "estimate"),
      )}
      <p class="t-caption">
        La despesa habitual és la mitjana diària dels moviments no recurrents dels últims 12
        mesos. L'import de la llum i altres factures que varien ve de
        <a href="/e/${code}/subministraments">Subministraments</a>. El rang va de no tenir cap despesa variable a tenir-ne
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
            aria-label="${days} dies"
            hx-get="/e/${code}/previsio/fragment/grafic?horitzo=${days}"
            hx-target="#previsio-contingut"
            hx-swap="outerHTML"
          >
            ${days} <span class="nomes-gran">dies</span><span class="nomes-mobil">d</span>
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
