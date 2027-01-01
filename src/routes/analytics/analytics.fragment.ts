/**
 * Analytics fragments.
 *
 * The charts are **islands**: the server writes the data inside a
 * `<script type="application/json">` and `public/grafics.js` draws it. There
 * is no client state and no bundler; if the JavaScript does not arrive, a gap
 * is shown and the rest of the page (the tables, the figures) keeps
 * working.
 */

import { html, raw } from "hono/html";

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
  shortMonth,
  tick,
} from "../../lib/format.ts";
import { money as decimal, toChartNumber, type MoneyString } from "../../lib/money.ts";
import type { Forecast } from "../../services/forecast.ts";
import type {
  CategoryTrend,
  CategoryTrends,
  MonthlyPoint,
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
}: {
  type: string;
  id: string;
  title: string;
  description: string;
  data: unknown;
  height?: number;
}): Html {
  return html`<section class="superficie targeta">
    <h2>${title}</h2>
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
 * `MonthlyPoint`, `SpendPart` and `ForecastPoint` are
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

/** The drawing alone, for the card of Previsió and the one of Inici. */
export function ForecastGraph(forecast: Forecast, height = 320): Html {
  const { lowPoint, horizonDays } = forecast;
  const lowest = lowPoint
    ? ` El punt més baix previst és d'uns ${rounded(lowPoint.amount)}, ${onDay(lowPoint.day)}.`
    : "";

  return html`<div
        data-grafic="previsio"
        id="grafic-previsio"
        class="grafic"
        style="--alçada:${String(height)}px"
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
          bills: forecast.events.map((e) => ({
            day: e.day,
            label: e.label,
            amount: money(e.amount),
          })),
        })}
      </div>` as Html;
}

export function ForecastChart(forecast: Forecast): Html {
  return html`<section class="card previsio-grafica">
    <div class="card-head"><h2 class="t-h2">Saldo, real i previst</h2></div>
    <div class="card-pad">${ForecastGraph(forecast)}</div>
  </section>` as Html;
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

// --- Categories ------------------------------------------------------------

/** Twelve narrow bars, on the category's own scale: the rhythm, not the weight. */
function RhythmBars({ monthly, color }: CategoryTrend): Html {
  const amounts = monthly.map(toChartNumber);
  const top = Math.max(...amounts, 0);
  // Past two years the bars would run out of the column.
  const step = amounts.length > 24 ? 216 / amounts.length : 9;
  const height = (value: number) =>
    top === 0 || value === 0 ? 0 : Math.max(1, (value / top) * 24);
  return html`<svg
    class="ritme"
    width="${String(Math.ceil(step * amounts.length))}"
    height="26"
    aria-hidden="true"
    style="fill:${categoryColor(color)}"
  >
    ${amounts.map(
      (value, i) =>
        html`<rect
          x="${(i * step).toFixed(1)}"
          y="${(26 - height(value)).toFixed(1)}"
          width="${(step * 0.67).toFixed(1)}"
          height="${height(value).toFixed(1)}"
          rx="1.5"
        />`,
    )}
  </svg>` as Html;
}

const changed = (change: MoneyString | null) =>
  change === null ? "—" : decimal(change).isZero() ? "Igual" : money(change);

/** «22,13 € més que abans», for where there is no column to say it. */
function changeInWords(change: MoneyString | null): string {
  if (change === null) return "";
  const by = decimal(change);
  if (by.isZero()) return "igual que abans";
  return `${balance(by.abs())} ${by.isNegative() ? "menys" : "més"} que abans`;
}

export function TrendTable(props: {
  trends: CategoryTrends;
  open: CategoryTrend;
  /** The one to point out. None for income: earning more is not a warning. */
  riser: CategoryTrend | undefined;
  href: (category: CategoryTrend) => string;
}): Html {
  const { trends, open, riser, href } = props;
  return html`<section class="card tendencia-llista" aria-label="Categories">
    <div class="tbl-wrap">
      <table class="tbl tendencia-taula">
        <thead>
          <tr>
            <th scope="col">Categoria</th>
            <th scope="col">Mes a mes</th>
            <th scope="col" class="r">Mitjana al mes</th>
            <th scope="col" class="r">Canvi</th>
            <th scope="col" class="r">Total</th>
          </tr>
        </thead>
        <tbody>
          ${trends.categories.map((category) => {
            const tone = category === riser ? "tendencia-puja" : "t-2";
            return html`<tr class="${category === open ? "is-selected" : ""}">
              <th scope="row">
                <a
                  href="${href(category)}"
                  ${category === open ? raw('aria-current="true"') : ""}
                >
                  <span class="dot" style="background:${categoryColor(category.color)}"></span>
                  <span class="m-body">
                    <span class="m-name">${category.name}</span>
                    <span class="tendencia-curt t-caption ${tone}"
                      >${changeInWords(category.change)}</span
                    >
                  </span>
                </a>
              </th>
              <td>${RhythmBars(category)}</td>
              <td class="r"><span class="amt">${balance(category.perMonth)}</span></td>
              <td class="r num ${tone}">${changed(category.change)}</td>
              <td class="r num">${balance(category.total)}</td>
            </tr>`;
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <td></td>
            <td class="r"><span class="amt">${balance(trends.perMonth)}</span></td>
            <td class="r num">${changed(trends.change)}</td>
            <td class="r num">${balance(trends.total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    <p class="tendencia-peu t-caption">
      Cada fila té la seva pròpia escala: les barres ensenyen el ritme, no quina categoria pesa
      més.
    </p>
  </section>` as Html;
}

/** 100, 200, 500, 1.000…: a top the axis can halve without decimals nobody reads. */
function roundTop(value: number): number {
  const unit = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return ([1, 2, 4, 6, 8, 10].find((n) => n * unit >= value) ?? 10) * unit;
}

/** One category's months, with the average of the period before as a line. */
function TrendChart({
  category,
  months,
  compared,
}: {
  category: CategoryTrend;
  months: string[];
  compared: string;
}): Html {
  const amounts = category.monthly.map(toChartNumber);
  const before = category.change === null ? null : toChartNumber(category.previousPerMonth);
  const highest = Math.max(...amounts);
  const top = roundTop(Math.max(highest, before ?? 0));
  const [left, base, tall] = [40, 146, 134];
  const step = (340 - left) / amounts.length;
  const bar = Math.min(step * 0.63, 40);
  const y = (value: number) => (base - (value / top) * tall).toFixed(1);
  // Beyond eight the names touch each other.
  const every = amounts.length > 8 ? Math.ceil(amounts.length / 6) : 1;
  const peak = months[amounts.indexOf(highest)];

  return html`<svg
      viewBox="0 0 340 170"
      class="tendencia-grafic"
      role="img"
      aria-label="${category.name}, mes a mes. ${
        peak ? `El més alt és ${shortMonth(peak)}, amb ${rounded(highest)}.` : ""
      } ${before === null ? "" : `La mitjana d'abans era de ${rounded(before)}.`}"
    >
      ${[0, top / 2, top].map(
        (value) => html`<path
            d="M${String(left)} ${y(value)}H340"
            class="${value === 0 ? "eix" : "graella"}"
          />
          <text x="${String(left - 6)}" y="${String(Number(y(value)) + 4)}" text-anchor="end">
            ${axis.format(value)}
          </text>`,
      )}
      ${amounts.map((value, i) => {
        const middle = left + step * (i + 0.5);
        return html`<rect
            x="${(middle - bar / 2).toFixed(1)}"
            y="${y(value)}"
            width="${bar.toFixed(1)}"
            height="${((value / top) * tall).toFixed(1)}"
            rx="2"
            style="fill:${categoryColor(category.color)}"
          />
          ${
            i % every === 0
              ? html`<text x="${middle.toFixed(1)}" y="164" text-anchor="middle">
                  ${tick(`${months[i] ?? ""}-01`)}
                </text>`
              : ""
          }`;
      })}
      ${before === null ? "" : html`<path d="M${String(left)} ${y(before)}H340" class="abans" />`}
    </svg>
    <div class="tendencia-llegenda t-caption">
      <span
        ><span class="mostra" style="background:${categoryColor(category.color)}"></span>Cada mes,
        en euros</span
      >
      ${
        before === null
          ? ""
          : html`<span><span class="mostra-ratlla"></span>Mitjana: ${compared}</span>`
      }
    </div>` as Html;
}

const axis = new Intl.NumberFormat("ca-ES", {
  maximumFractionDigits: 1,
  useGrouping: "always",
});

const movementCount = (n: number) => `${String(n)} ${n === 1 ? "moviment" : "moviments"}`;

export function TrendPanel(props: {
  category: CategoryTrend;
  months: string[];
  compared: string;
  /** The list again, which only a phone needs. */
  back: string;
  movements: string;
}): Html {
  const { category, months, compared, back, movements } = props;
  const total = toChartNumber(category.total);
  const words = changeInWords(category.change);

  return html`<aside class="card tendencia-detall" aria-label="${category.name}">
    <a class="tendencia-torna btn btn-ghost btn-sm" href="${back}"
      >${Icon("chev-left", "sm")}Totes les categories</a
    >
    <div class="tendencia-titol">
      <span class="dot dot-lg" style="background:${categoryColor(category.color)}"></span>
      <div>
        <h2 class="t-h2">${category.name}</h2>
        <span class="t-caption">${movementCount(category.transactions)} · ${balance(category.total)}</span>
      </div>
    </div>
    <div class="tendencia-mitjana">
      <span class="t-kpi">${balance(category.perMonth)}</span>
      <span class="t-small t-2">de mitjana al mes${words ? `, ${words}` : ""}</span>
    </div>
    <div class="tendencia-bloc">${TrendChart({ category, months, compared })}</div>
    ${
      category.parts.length === 0
        ? ""
        : html`<div class="tendencia-bloc">
            <h3 class="t-overline">Subcategories</h3>
            ${category.parts.map(
              (part) => html`<div class="tendencia-part">
                <span class="m-body">
                  <span class="m-name">${part.name}</span>
                  <span class="t-caption">${movementCount(part.transactions)}</span>
                </span>
                <span class="bar"
                  ><span
                    style="width:${String(total === 0 ? 0 : Math.round((toChartNumber(part.amount) / total) * 100))}%;background:${categoryColor(category.color)}"
                  ></span
                ></span>
                <span class="amt">${balance(part.amount)}</span>
              </div>`,
            )}
          </div>`
    }
    ${
      category.transactions === 0
        ? ""
        : html`<div class="tendencia-bloc">
            <a class="btn" href="${movements}"
              >Veure'ls a Moviments${Icon("arrow-right", "sm")}</a
            >
          </div>`
    }
  </aside>` as Html;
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
    `/e/${code}/moviments?${new URLSearchParams({ ...filter, des: tag.from, sense_traspassos: "1" }).toString()}`;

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
