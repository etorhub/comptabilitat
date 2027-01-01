/**
 * Previsibilitat, the second tab of Previsió: how much of what was spent was
 * foreseen, and how far off a month tends to be.
 */

import { html, raw } from "hono/html";

import { Icon, PageHead, Tabs } from "../../components/ui.ts";
import {
  balance,
  capitalized,
  inMonth,
  monthName,
  rounded,
  shortDate,
  shortMonth,
  theMonth,
} from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money as decimal, type MoneyString } from "../../lib/money.ts";
import { formatMonth } from "../../lib/time.ts";
import {
  MONTHS_BEFORE,
  type Cause,
  type MonthScore,
  type Predictability,
} from "../../services/predictability-rules.ts";
import type { TransactionView } from "../../services/transactions.ts";

export interface PredictabilityProps {
  code: string;
  result: Predictability;
  /** The month that is open below the chart. */
  selected: MonthScore | null;
  /** The movements its causes talk about. */
  movements: TransactionView[];
  recurrents: number;
}

/** The tabs of Previsió, the same on its three pages. */
export function ForecastTabs(
  code: string,
  active: "saldo" | "previsibilitat" | "recurrents",
  recurrents: number,
): Html {
  return Tabs([
    { href: `/e/${code}/previsio`, label: "Saldo previst", active: active === "saldo" },
    {
      href: `/e/${code}/previsio/previsibilitat`,
      label: "Previsibilitat",
      active: active === "previsibilitat",
    },
    {
      href: `/e/${code}/previsio/recurrents`,
      label: "Recurrents",
      count: recurrents,
      active: active === "recurrents",
    },
  ]);
}

/** «En 10 dels últims 12 mesos, l'imprevist no ha passat de 233 €.» */
export function marginSentence({ margin, months }: Predictability): string {
  if (margin === null) return "";
  const { within, amount } = margin;
  return within === months.length
    ? `En els últims ${within} mesos, l'imprevist no ha passat de ${rounded(amount)}.`
    : `En ${within} dels últims ${months.length} mesos, l'imprevist no ha passat de ${rounded(amount)}.`;
}

const score = (index: number | null) => (index === null ? "—" : String(index));

function Figure(label: string, value: string, sub: string): Html {
  return html`<div class="kpi">
    <span class="kpi-label">${label}</span>
    <span class="t-kpi-sm">${value}</span>
    <span class="kpi-sub">${sub}</span>
  </div>` as Html;
}

function Figures({ months, index, spent, foreseen, margin, worst }: Predictability): Html {
  const isCalm = worst === null || decimal(worst.unforeseen).lt(1);
  return html`<section class="card previsio-xifres" aria-label="Xifres clau">
    ${Figure(
      months.length === 1 ? "Índex, 1 mes" : `Índex, ${months.length} mesos`,
      index === null ? "—" : `${index} de 100`,
      `${rounded(foreseen)} previstos de ${rounded(spent)} gastats`,
    )}
    ${Figure(
      "Marge d'error",
      margin === null ? "—" : `${rounded(margin.amount)} al mes`,
      margin === null
        ? "Encara hi ha pocs mesos"
        : `${margin.within} de ${months.length} mesos no l'han passat`,
    )}
    ${Figure(
      "El pitjor mes",
      isCalm ? "—" : rounded(worst.unforeseen),
      isCalm ? "Cap imprevist" : `no previstos ${inMonth(`${worst.month}-01`)}`,
    )}
  </section>` as Html;
}

/** A link that also swaps the page in place, so that the scroll stays. */
function monthLink(code: string, month: string) {
  const query = `?mes=${month}`;
  return html`href="/e/${code}/previsio/previsibilitat${query}"
  hx-get="/e/${code}/previsio/previsibilitat/fragment/mes${query}"
  hx-target="#previsibilitat-contingut" hx-swap="outerHTML"`;
}

const current = (isSelected: boolean) => (isSelected ? raw('aria-current="true"') : "");

function Columns({ code, result, selected }: PredictabilityProps): Html {
  const highest = Math.max(1, ...result.months.map(({ spent }) => decimal(spent).toNumber()));
  const part = (kind: string, amount: MoneyString) => {
    const share = decimal(amount).dividedBy(highest).times(100).toFixed(2);
    return decimal(amount).lt(1)
      ? ""
      : html`<span class="pb-${kind}" style="height:${share}%"></span>`;
  };

  return html`<section class="card">
    <div class="card-head pb-cap">
      <h2 class="t-h2">Què estava previst, mes a mes</h2>
      <ul class="pb-llegenda t-caption">
        <li><span class="pb-rebuts"></span>Rebuts previstos</li>
        <li><span class="pb-habitual"></span>Despesa habitual</li>
        <li><span class="pb-imprevist"></span>No previst</li>
      </ul>
    </div>
    <div class="card-pad">
      <div class="pb-columnes">
        ${result.months.map((month) => {
          const { bills, habitual, unforeseen, index } = month;
          const day = `${month.month}-01`;
          return html`<a
            class="pb-columna"
            ${monthLink(code, month.month)}
            ${current(month.month === selected?.month)}
            title="${capitalized(formatMonth(month.month))}: ${rounded(bills)} de rebuts, ${rounded(habitual)} d'habitual i ${rounded(unforeseen)} no previstos"
            aria-label="${capitalized(formatMonth(month.month))}, índex ${score(index)}"
          >
            <span class="pb-pila">
              <span class="pb-index num">${score(index)}</span>
              ${part("imprevist", unforeseen)}${part("habitual", habitual)}${part("rebuts", bills)}
            </span>
            <span class="t-caption">${shortMonth(day).split(" ")[0]}</span>
          </a>`;
        })}
      </div>
      <p class="t-caption pb-nota">
        L'alçada és el que vas gastar. El número de dalt és l'índex del mes.
      </p>
    </div>
  </section>` as Html;
}

function MonthsTable({ code, result, selected }: PredictabilityProps): Html {
  return html`<section class="card pb-mesos">
    <table class="tbl">
      <thead>
        <tr>
          <th scope="col">Mes</th>
          <th scope="col" class="r">Gastat</th>
          <th scope="col" class="r nomes-gran">Previst</th>
          <th scope="col" class="r">No previst</th>
          <th scope="col" class="r">Índex</th>
        </tr>
      </thead>
      <tbody>
        ${result.months.toReversed().map(
          ({ month, spent, foreseen, unforeseen, index }) => html`<tr
            class="${month === selected?.month ? "pb-triat" : ""}"
          >
            <th scope="row">
              <a ${monthLink(code, month)} ${current(month === selected?.month)}
                >${capitalized(monthName(`${month}-01`))}<span class="nomes-gran"> del ${month.slice(0, 4)}</span></a
              >
            </th>
            <td class="r num">${rounded(spent)}</td>
            <td class="r num nomes-gran">${rounded(foreseen)}</td>
            <td class="r num">${rounded(unforeseen)}</td>
            <td class="r num"><strong>${score(index)}</strong></td>
          </tr>`,
        )}
      </tbody>
    </table>
  </section>` as Html;
}

function why({ why: reason, extra }: Cause): string {
  switch (reason) {
    case "new":
      return "Primer càrrec d'un rebut nou";
    case "paused":
      return "D'un recurrent en pausa";
    case "dearer":
      return `${rounded(extra ?? "0")} més del que s'esperava`;
    case "purchase":
      return "Fora dels rebuts";
  }
}

function Causes({ code, selected, movements }: PredictabilityProps): Html {
  const rows = (selected?.causes ?? []).flatMap((cause) => {
    const movement = movements.find(({ id }) => id === cause.id);
    return movement ? [{ cause, movement }] : [];
  });
  if (rows.length === 0) return html`` as Html;

  return html`<h3 class="t-h3">El que més hi pesa</h3>
    <ul class="pb-causes">
      ${rows.map(
        ({ cause, movement }) => html`<li>
          <a
            href="/e/${code}/moviments?des=${movement.bookingDate}&fins=${movement.bookingDate}&moviment=${String(movement.id)}"
          >
            <span class="m-body">
              <span class="m-name">${movement.title}</span>
              <span class="m-meta">${shortDate(movement.bookingDate)} · ${why(cause)}</span>
            </span>
            <span class="num">${rounded(cause.amount)}</span>
            ${Icon("chev-right", "sm")}
          </a>
        </li>`,
      )}
    </ul>
    ${
      rows.some(({ cause }) => cause.why === "purchase")
        ? html`<p class="t-caption">
          Si una d'aquestes despeses s'ha de repetir, afegeix-la a
          <a href="/e/${code}/previsio/recurrents">Recurrents</a> i la pròxima ja comptarà com a
          prevista.
        </p>`
        : ""
    }` as Html;
}

const line = (label: string, amount: MoneyString) =>
  html`<div class="previsio-compte">
    <span>${label}</span><span class="num">${balance(amount)}</span>
  </div>`;

function StepByStep(props: PredictabilityProps): Html {
  const { selected } = props;
  if (selected === null) return html`` as Html;

  return html`<aside class="card card-pad previsio-calcul pb-detall">
    <h2 class="t-h3">${capitalized(monthName(`${selected.month}-01`))}, pas a pas</h2>
    ${line("Rebuts, fins a l'import esperat", selected.bills)}
    ${line("Despesa habitual, fins a la mitjana", selected.habitual)}
    <hr class="divider" />
    ${line("Previst", selected.foreseen)} ${line("No previst", selected.unforeseen)}
    <hr class="divider" />
    ${line("Gastat", selected.spent)}
    <p class="pb-formula">
      ${
        selected.index === null
          ? `No hi va haver cap despesa ${inMonth(`${selected.month}-01`)}.`
          : html`${balance(selected.foreseen)} de ${balance(selected.spent)} =
            <strong>${selected.index} de 100</strong>`
      }
    </p>
    ${Causes(props)}
  </aside>` as Html;
}

function Explanation(): Html {
  return html`<section class="card card-pad previsio-calcul">
    <h2 class="t-h3">Com es calcula</h2>
    <p class="t-caption">
      L'índex és la part de la despesa que ja era prevista. Cada rebut es compara amb els
      càrrecs d'abans. La resta es compara amb la mitjana diària dels 12 mesos anteriors, o dels
      que hi hagi. Tot el que en passa és no previst.
    </p>
    <p class="t-caption">
      El marge deixa fora els dos pitjors mesos de dotze, o el pitjor si encara no n'hi ha
      dotze. Un recurrent compta com a previst des del segon càrrec, encara que l'hagis
      confirmat més tard.
    </p>
    <p class="t-caption">
      No hi entren els ingressos ni els traspassos, i gastar de menys no baixa l'índex.
    </p>
  </section>` as Html;
}

export function PredictabilityContent(props: PredictabilityProps): Html {
  const { code, result, recurrents } = props;
  const { months, index } = result;
  const first = months[0];
  const last = months.at(-1);

  return html`<div id="previsibilitat-contingut" class="previsio previsibilitat">
    ${PageHead({ title: "Previsió" })} ${ForecastTabs(code, "previsibilitat", recurrents)}
    ${
      first === undefined || last === undefined
        ? html`<section class="card card-pad">
          <p class="t-body">
            Encara no hi ha prou historial. Cal un mes tancat amb ${MONTHS_BEFORE} mesos sencers
            al davant per saber què era d'esperar.
          </p>
        </section>`
        : html`<div class="previsio-resposta">
            <p>
              ${
                index === null
                  ? "No hi ha cap despesa en els últims mesos."
                  : `De cada 100 € que gastes, ${index} ja estaven previstos.`
              }
            </p>
            <p class="page-sub">
              ${
                months.length === 1
                  ? `Comptant només ${theMonth(`${last.month}-01`)}, l'únic mes amb prou historial al davant.`
                  : `Comptant els últims ${months.length} mesos tancats, ${theMonth(`${first.month}-01`, "del")} ${inMonth(`${last.month}-01`)}.`
              }
            </p>
          </div>
          ${Figures(result)} ${Columns(props)}
          <div class="previsio-cos">
            ${MonthsTable(props)}
            <div class="previsio-costat">${StepByStep(props)} ${Explanation()}</div>
          </div>`
    }
  </div>` as Html;
}
