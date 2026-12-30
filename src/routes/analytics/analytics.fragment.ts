/**
 * Analytics fragments.
 *
 * The charts are **islands**: the server writes the data inside a
 * `<script type="application/json">` and `public/grafics.js` draws it. There
 * is no client state and no bundler; if the JavaScript does not arrive, a gap
 * is shown and the rest of the page (the tables, the figures) keeps
 * working.
 */

import { html } from "hono/html";

import { Icon } from "../../components/ui.ts";
import type { Html } from "../../lib/html.ts";
import { jsonScript } from "../../lib/http.ts";
import { categoryColor } from "../../lib/category-color.ts";
import {
  balance,
  money,
  monthSpan,
  onDay,
  rounded,
  shortDate,
  tick,
} from "../../lib/format.ts";
import { money as decimal, toChartNumber } from "../../lib/money.ts";
import { formatMonth } from "../../lib/time.ts";
import {
  AVERAGE_MONTHS,
  type BalancePoint,
  type MonthlyBalanceChanges,
} from "../../services/balances.ts";
import { leastSquaresLine, type Forecast } from "../../services/forecast.ts";
import type {
  MonthlyPoint,
  CategoryPart,
  SpendPart,
  TagReport,
} from "../../services/reports.ts";

/**
 * A chart's wrapper.
 *
 * `role="img"` with a description: a chart with no alternative text says
 * nothing to someone using a screen reader. The table that usually sits next
 * to it is the readable version of the same data.
 */
function Chart({
  type,
  id,
  title,
  description,
  data,
  height = 260,
  header = "",
}: {
  type: string;
  id: string;
  title: string;
  description: string;
  data: unknown;
  height?: number;
  /** What goes between the title and the chart: the figures that sum it up. */
  header?: Html | "";
}): Html {
  return html`<section class="superficie targeta">
    <h2>${title}</h2>
    ${header}
    <div
      data-grafic="${type}"
      id="${id}"
      class="grafic"
      style="--alçada:${String(height)}px"
      role="img"
      aria-label="${description}"
    >
      ${jsonScript(`${id}-dades`, data)}
    </div>
  </section>` as Html;
}

/**
 * Amounts are converted to `number` here, not in the services.
 *
 * `MonthlyPoint`, `CategoryPart`, `BalancePoint` and `ForecastPoint` are
 * `MoneyString`: the same row serves both the tables (`PartsTable`, the
 * forecast page) and the
 * chart. Changing the service's type to keep the chart happy would have
 * broken those tables — the formatters do not accept a chart `number`. The chart is
 * the only thing that needs `number`, so it is the one that asks for it, with
 * `toChartNumber()`.
 */
export function MonthlyChart(data: MonthlyPoint[]): Html {
  return Chart({
    type: "mensual",
    id: "grafic-mensual",
    title: "Mes a mes",
    description: "Ingressos, despeses fixes i variables, i resultat de cada mes",
    data: data.map((d) => ({
      periode: d.periode,
      income: toChartNumber(d.income),
      fixedExpenses: toChartNumber(d.fixedExpenses),
      variableExpenses: toChartNumber(d.variableExpenses),
      cleaned: toChartNumber(d.cleaned),
      ...(d.inProgress ? { inProgress: true } : {}),
    })),
  });
}

export function CategoryChart(data: CategoryPart[]): Html {
  return Chart({
    type: "categories",
    id: "grafic-categories",
    title: "On van les despeses",
    description: "Repartiment de la despesa per categoria",
    data: data.map((d) => ({
      categoryName: d.categoryName,
      color: d.color,
      amount: toChartNumber(d.amount),
    })),
  });
}

/**
 * The balance day by day, its least-squares line over the same days, and two
 * figures: how much it moved in the last closed month and in an average month.
 *
 * The line follows what is drawn (`?days=` changes it); the figures do not,
 * they always look at whole calendar months.
 */
export function BalanceChart(data: BalancePoint[], changes: MonthlyBalanceChanges): Html {
  const trend = leastSquaresLine(data.map((d) => decimal(d.balance)));
  return Chart({
    type: "saldos",
    id: "grafic-saldos",
    title: "Evolució del saldo",
    description:
      "Saldo dia a dia, reconstruit cap enrere des del saldo d'avui, i la seva tendència",
    header: BalanceChanges(changes),
    data: data.map((d, i) => ({
      day: d.day,
      balance: toChartNumber(d.balance),
      trend: toChartNumber(trend[i] ?? decimal(d.balance)),
    })),
  });
}

function signed(amount: string): string {
  return money(amount);
}

function signOf(amount: string): "positiu" | "negatiu" {
  return amount.startsWith("-") ? "negatiu" : "positiu";
}

export function BalanceChanges({ lastMonth, average }: MonthlyBalanceChanges): Html {
  return html`<div class="xifres xifres-compactes">
    ${
      lastMonth
        ? Stat({
            tag: "Últim mes",
            value: signed(lastMonth.change),
            to: signOf(lastMonth.change),
            detail: formatMonth(lastMonth.period),
          })
        : Stat({ tag: "Últim mes", value: "—", detail: "encara no hi ha cap mes sencer" })
    }
    ${
      average
        ? Stat({
            tag: "Mitjana mensual",
            value: signed(average.change),
            to: signOf(average.change),
            detail:
              average.months >= AVERAGE_MONTHS
                ? `últims ${String(AVERAGE_MONTHS)} mesos`
                : average.months === 1
                  ? "mitjana d'1 mes"
                  : `mitjana de ${String(average.months)} mesos`,
          })
        : Stat({ tag: "Mitjana mensual", value: "—", detail: "encara no hi ha cap mes sencer" })
    }
  </div>` as Html;
}

export function ForecastChart(forecast: Forecast): Html {
  const { lowPoint, horizonDays } = forecast;
  const lowest = lowPoint
    ? ` El punt més baix previst és d'uns ${rounded(lowPoint.amount)}, ${onDay(lowPoint.day)}.`
    : "";

  return html`<section class="card">
    <div class="card-head"><h2 class="t-h2">Saldo, real i previst</h2></div>
    <div class="card-pad">
      <div
        data-grafic="previsio"
        id="grafic-previsio"
        class="grafic"
        style="--alçada:320px"
        role="img"
        aria-label="Saldo real fins avui i saldo previst a ${horizonDays} dies, amb el rang entre només rebuts i despesa alta.${lowest}"
      >
        ${jsonScript("grafic-previsio-dades", {
          history: forecast.history.map((p) => ({
            day: p.day,
            balance: toChartNumber(p.balance),
          })),
          points: forecast.points.map((p) => ({
            day: p.day,
            expected: toChartNumber(p.expected),
            low: toChartNumber(p.low),
            high: toChartNumber(p.high),
          })),
          threshold: toChartNumber(forecast.threshold),
          billDays: [...new Set(forecast.events.map((e) => e.day))],
        })}
      </div>
    </div>
  </section>` as Html;
}

// --- Figures ---------------------------------------------------------------

export interface StatProps {
  tag: string;
  value: string;
  detail?: Html | string;
  to?: "positiu" | "negatiu" | "";
  href?: string;
}

export function Stat({ tag, value, detail, to = "", href }: StatProps): Html {
  const body = html`<span class="xifra-etiqueta">${tag}</span>
    <strong class="xifra-valor ${to}">${value}</strong>
    ${detail ? html`<small class="text-suau">${detail}</small>` : ""}`;

  return href
    ? (html`<a class="xifra xifra-enllac" href="${href}">${body}</a>` as Html)
    : (html`<div class="xifra">${body}</div>` as Html);
}

// --- Breakdowns ------------------------------------------------------------

const percent = (share: number) => {
  const whole = Math.round(share * 100);
  return whole === 0 && share > 0 ? "< 1 %" : `${String(whole)} %`;
};

/** Name, Part, Import, % and Moviments, with the total the lines add up to. */
export function PartsTable(what: string, parts: SpendPart[], empty: string): Html {
  if (parts.length === 0) return html`<p class="card-pad t-caption">${empty}</p>` as Html;

  const longest = Math.max(...parts.map((part) => part.share));
  const total = parts.reduce((acc, part) => acc.plus(decimal(part.amount)), decimal("0"));
  const transactions = parts.reduce((acc, part) => acc + part.transactions, 0);

  return html`<div class="tbl-wrap">
    <table class="tbl desglos">
      <thead>
        <tr>
          <th scope="col">${what}</th>
          <th scope="col">Part</th>
          <th scope="col" class="r">Import</th>
          <th scope="col" class="r">%</th>
          <th scope="col" class="r">Moviments</th>
        </tr>
      </thead>
      <tbody>
        ${parts.map(
          (part) => html`<tr>
            <th scope="row">
              ${part.color ? html`<span class="dot" style="background:${categoryColor(part.color)}"></span>` : ""}
              ${part.name}
            </th>
            <td>
              <div class="bar">
                <span
                  style="width:${String(longest === 0 ? 0 : Math.round((part.share / longest) * 100))}%;background:${categoryColor(part.color)}"
                ></span>
              </div>
            </td>
            <td class="r"><span class="amt">${balance(part.amount)}</span></td>
            <td class="r num t-2">${percent(part.share)}</td>
            <td class="r num t-2">${String(part.transactions)}</td>
          </tr>`,
        )}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td></td>
          <td class="r"><span class="amt">${balance(total)}</span></td>
          <td class="r num t-2">100 %</td>
          <td class="r num t-2">${String(transactions)}</td>
        </tr>
      </tfoot>
    </table>
  </div>` as Html;
}

// --- Tags ------------------------------------------------------------------

/** One bar a month. The tallest is solid; a month with nothing keeps its place. */
function TagBars({ name, months, from, to }: TagReport): Html {
  const amounts = months.map((point) => decimal(point.expenses).toNumber());
  const top = Math.max(...amounts);
  const every = Math.ceil(months.length / 6);

  return html`<div
      class="etiqueta-barres"
      role="img"
      aria-label="Despesa de ${name} per mes, ${monthSpan(from, to)}"
    >
      ${amounts.map(
        (amount) => html`<span
          class="${amount === 0 ? "is-empty" : amount === top ? "is-top" : ""}"
          style="height:${String(top === 0 ? 0 : Math.round((amount / top) * 100))}%"
        ></span>`,
      )}
    </div>
    <div class="etiqueta-mesos" aria-hidden="true">
      ${months.map(
        ({ month }, index) =>
          html`<span>${index % every === 0 ? tick(`${month}-01`) : ""}</span>`,
      )}
    </div>` as Html;
}

export interface TagCardProps {
  code: string;
  tag: TagReport;
  canRemove: boolean;
  kept: string[];
}

export function TagCard({ code, tag, canRemove, kept }: TagCardProps): Html {
  const count = tag.transactionCount === 1 ? "1 moviment" : `${tag.transactionCount} moviments`;
  const suggestion = kept.includes(tag.name) ? null : tag.onlyMerchant;
  // Moviments opens on the current month, so the link says where the tag starts.
  const movements = (filter: Record<string, string>) =>
    `/e/${code}/moviments?${new URLSearchParams({ ...filter, des: tag.from }).toString()}`;

  return html`<article class="card">
    <header class="etiqueta-cap">
      <div>
        <h3 class="tag">${tag.name}</h3>
        <span class="t-caption">${count} · ${monthSpan(tag.from, tag.to)}</span>
      </div>
      <div class="r">
        <span class="t-kpi-sm">${money(decimal(tag.expenses).negated())}</span>
        ${
          decimal(tag.income).isZero()
            ? ""
            : html`<span class="t-caption">i ${balance(tag.income)} d'ingressos</span>`
        }
      </div>
    </header>
    ${
      suggestion
        ? html`<div class="etiqueta-cos">
            <div class="notice is-info">
              ${Icon("bulb")}
              <span
                >Tots són de <b>${suggestion.name}</b>. Per seguir un comerç no cal una etiqueta:
                el filtre Comerç ho fa sol.</span
              >
            </div>
            <div class="toolbar">
              <a class="btn btn-sm" href="${movements({ comerc: String(suggestion.id) })}"
                >${Icon("filter", "sm")}Filtra per ${suggestion.name}</a
              >
              ${
                canRemove
                  ? html`<button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    hx-post="/e/${code}/etiquetes/${encodeURIComponent(tag.name)}/esborra"
                    hx-vals='{"torna":"informes"}'
                    hx-confirm="Treure «${tag.name}» de tots els moviments d'aquest espai?"
                  >
                    Treu l'etiqueta
                  </button>`
                  : ""
              }
              <a
                class="btn btn-ghost btn-sm"
                href="/e/${code}/informes?${new URLSearchParams([
                  ["tab", "etiquetes"],
                  ...[...kept, tag.name].map((name) => ["mante", name]),
                ]).toString()}"
                >Mantén-la</a
              >
            </div>
          </div>`
        : html`<div class="etiqueta-cos">
              <div>${TagBars(tag)}</div>
              <div class="etiqueta-parts" aria-hidden="true">
                ${tag.parts.map(
                  (part) => html`<span
                    style="flex-grow:${String(part.share)};background:${categoryColor(part.color)}"
                  ></span>`,
                )}
              </div>
              <ul class="etiqueta-llegenda">
                ${tag.parts.map(
                  (part) => html`<li>
                    <span
                      ><span class="dot" style="background:${categoryColor(part.color)}"></span>${part.name}</span
                    >
                    <span class="amt">${balance(part.amount)}</span>
                    <span class="num">${percent(part.share)}</span>
                  </li>`,
                )}
              </ul>
            </div>
            <div class="card-foot">
              <a class="t-small" href="${movements({ etiqueta: tag.name })}"
                >${tag.transactionCount === 1 ? "Veure el moviment" : `Veure els ${count}`}</a
              >
            </div>`
    }
  </article>` as Html;
}

/**
 * The balance in the dashboard header.
 *
 * **It is not an out-of-band target**, even though `AGENTS.md` used to say
 * so: synchronizing is done from `/connexions`, an administration page with
 * no particular workspace, and the balance lives in a workspace's dashboard
 * (`/e/:codi`) —two pages that never coexist in the browser's DOM. There is
 * no mutation in the dashboard itself that has to refresh it without a
 * reload. It stays up to date because **it is recomputed every time the
 * dashboard is loaded**.
 */
export function HeaderBalance({
  balance: amount,
  date,
}: {
  balance: string;
  date: string | null;
}): Html {
  return html`<div id="saldo-capcalera" class="xifra">
    <span class="xifra-etiqueta">Saldo</span>
    <strong class="xifra-valor">${balance(amount)}</strong>
    <small class="text-suau">
      ${date ? html`a ${shortDate(date)}` : "encara no s'ha importat cap saldo"}
    </small>
  </div>` as Html;
}
