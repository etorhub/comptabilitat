/**
 * The pieces of Estalvi that a request can redraw: the challenges, the goal
 * picker and the month chart.
 */

import { html, raw } from "hono/html";

import { fieldError, Select, type FieldErrors } from "../../components/form.ts";
import { Button, Field, Icon, Notice } from "../../components/ui.ts";
import { categoryColor } from "../../lib/category-color.ts";
import {
  balance,
  inMonth,
  monthName,
  ofMonth,
  rounded,
  shortMonth,
  tick,
} from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { jsonScript } from "../../lib/http.ts";
import {
  Decimal,
  money,
  toChartNumber,
  toMoneyString,
  type MoneyString,
} from "../../lib/money.ts";
import type {
  ChallengeBoard,
  ChallengeView,
  DayPoint,
  GoalChoice,
  OpenMonth,
} from "../../services/savings.ts";
import { MAX_CHALLENGES } from "../../services/savings-rules.ts";

export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const named = (month: string) => monthName(`${month}-01`);

export function Dot(stored: string | null): Html {
  return html`<span class="dot" style="background:${raw(categoryColor(stored))}"></span>` as Html;
}

/** «Restauració, menys de 60 €» */
export const challengeText = (row: ChallengeView) =>
  `${row.name}, menys de ${rounded(row.limit)}`;

// --- The month, day by day -------------------------------------------------

const number = (value: MoneyString | null) => (value === null ? null : toChartNumber(value));

export function SavingsChart(
  view: Pick<OpenMonth, "points" | "goalMonth" | "projection">,
): Html {
  const { points, goalMonth, projection } = view;
  const ending = projection
    ? ` Amb la despesa habitual, el mes acaba amb uns ${rounded(projection.expected)}.`
    : "";

  return html`<div
    data-grafic="estalvi"
    id="grafic-estalvi"
    class="grafic"
    style="--alçada:290px"
    role="img"
    aria-label="Estalvi acumulat ${ofMonth(`${goalMonth.month}-01`)}, dia a dia. Fins avui és de ${rounded(goalMonth.saved)}.${ending} L'objectiu és de ${rounded(goalMonth.goal)}."
  >
    ${jsonScript("grafic-estalvi-dades", {
      goal: toChartNumber(goalMonth.goal),
      points: points.map((point: DayPoint) => ({
        day: point.day,
        real: number(point.real),
        expected: number(point.expected),
        low: number(point.low),
        high: number(point.high),
      })),
    })}
  </div>` as Html;
}

// --- Challenges ------------------------------------------------------------

export interface ChallengesProps {
  code: string;
  board: ChallengeBoard;
  canEdit: boolean;
  /** Top-level spending categories, for the form. */
  categories: { value: number; text: string }[];
  values?: { categoria: string; limit: string };
  errors?: FieldErrors;
}

function ChallengeRow(props: {
  code: string;
  row: ChallengeView;
  /** How much of the month has gone, from 0 to 1. */
  elapsed: number;
  daysLeft: number;
  lastDay: number;
  canEdit: boolean;
}): Html {
  const { code, row, elapsed, daysLeft, lastDay, canEdit } = props;
  const left = money(row.limit).minus(money(row.spent));
  const share = Decimal.min(money(row.spent).dividedBy(money(row.limit)), 1).toNumber();
  const tight = row.met && share > elapsed;
  const message = !row.met
    ? left.isZero()
      ? "Has arribat al límit."
      : `Has passat el límit de ${balance(left.abs())}.`
    : tight
      ? `Vas just: et queden ${balance(left)} i ${daysLeft === 1 ? "falta 1 dia" : `falten ${daysLeft} dies`}.`
      : `Et queden ${balance(left)} fins al ${lastDay}.`;

  return html`<li class="repte">
    <div class="repte-cap">
      <span class="repte-nom">${Dot(row.color)}${challengeText(row)}</span>
      <span class="amt t-small">${balance(row.spent)}</span>
      ${
        canEdit
          ? Button({
              icon: "x",
              variant: "ghost",
              size: "sm",
              ariaLabel: `Treu el repte de ${row.name}`,
              attributes:
                html` hx-post="/e/${code}/estalvi/reptes/${row.categoryId}/treu" hx-target="#reptes" hx-swap="outerHTML"` as Html,
            })
          : ""
      }
    </div>
    <div class="repte-barra" style="--fet:${(share * 100).toFixed(0)}%;--avui:${(elapsed * 100).toFixed(0)}%">
      <span style="background:${raw(categoryColor(row.color))}"></span><i aria-hidden="true"></i>
    </div>
    <span class="t-caption${tight || !row.met ? " repte-just" : ""}">${message}</span>
  </li>` as Html;
}

export function Challenges(props: ChallengesProps): Html {
  const { code, board, canEdit, categories, values, errors } = props;
  const { challenges, suggestion, next, month, today } = board;
  const url = `/e/${code}/estalvi/reptes`;
  const lastDay = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
  ).getUTCDate();
  const day = Number(today.slice(8, 10));
  const room = canEdit && challenges.length < MAX_CHALLENGES;

  return html`<section class="card" id="reptes">
    <div class="card-head">
      <h2 class="t-h2">Reptes ${ofMonth(`${month}-01`)}</h2>
      <span class="t-caption">${challenges.length} de ${MAX_CHALLENGES}</span>
    </div>
    <div class="card-pad reptes-cos">
      ${
        challenges.length === 0
          ? html`<p class="t-body t-2">
              Un repte és gastar menys en una categoria. Si el compleixes, el segell del mes porta
              un rombe.
            </p>`
          : html`<ul class="reptes-llista">
                ${challenges.map((row) =>
                  ChallengeRow({
                    code,
                    row,
                    elapsed: day / lastDay,
                    daysLeft: lastDay - day,
                    lastDay,
                    canEdit,
                  }),
                )}
              </ul>
              <p class="t-caption">La ratlla vertical és avui: si la barra no hi arriba, vas bé.</p>`
      }
      ${
        room && suggestion
          ? html`<div class="reptes-idea">
              <p class="t-small t-2">
                ${Icon("bulb", "sm")}
                <span>
                  ${suggestion.name}, menys de ${rounded(suggestion.limit)}. En un mes normal hi
                  gastes ${rounded(suggestion.usual)}.
                </span>
              </p>
              <div class="toolbar">
                <form hx-post="${url}" hx-target="#reptes" hx-swap="outerHTML" hx-disabled-elt="find button">
                  <input type="hidden" name="categoria" value="${suggestion.categoryId}" />
                  <input type="hidden" name="limit" value="${plain(suggestion.limit)}" />
                  ${Button({ label: "Afegeix el repte", size: "sm", type: "submit" })}
                </form>
                ${
                  next === null
                    ? ""
                    : Button({
                        label: "Un altre",
                        size: "sm",
                        variant: "ghost",
                        attributes:
                          html` hx-get="/e/${code}/estalvi/fragment/reptes?proposta=${next}" hx-target="#reptes" hx-swap="outerHTML"` as Html,
                      })
                }
              </div>
            </div>`
          : ""
      }
      ${
        room
          ? html`<details class="reptes-propi" ${errors ? raw("open") : ""}>
              <summary class="t-small">Fes-ne un de teu</summary>
              <form hx-post="${url}" hx-target="#reptes" hx-swap="outerHTML" hx-disabled-elt="find button">
                ${Select({
                  name: "categoria",
                  id: "repte-categoria",
                  tag: "Categoria",
                  empty: "Tria una categoria",
                  options: categories,
                  value: values?.categoria,
                  errors,
                })}
                ${Field({
                  name: "limit",
                  id: "repte-limit",
                  label: "Menys de (€ al mes)",
                  value: values?.limit,
                  error: fieldError(errors, "limit"),
                  autocomplete: "off",
                })}
                ${Button({ label: "Afegeix el repte", type: "submit" })}
              </form>
            </details>`
          : ""
      }
    </div>
  </section>` as Html;
}

// --- The goal --------------------------------------------------------------

/** 1250 · 1250,50, as somebody would type it. */
export function plain(value: MoneyString): string {
  return money(value).toFixed(2).replace(/\.00$/, "").replace(".", ",");
}

export interface GoalPickerProps {
  code: string;
  choice: GoalChoice;
  /** What the drawing is made with. Null: nothing valid has been written. */
  goal: MoneyString | null;
  /** What was typed, when it is not valid. */
  typed?: string;
  error?: string;
}

/** The starting points and the last months against the goal. */
export function GoalHistory({ code, choice, goal }: GoalPickerProps): Html {
  const { history, points } = choice;
  const hits = (amount: MoneyString) =>
    history.filter((row) => money(row.saved).gte(money(amount))).length;
  const outOf = `${history.length === 1 ? "1 mes" : `${history.length} mesos`}`;
  const values = [...history.map((row) => row.saved), goal ?? "0.00", "0.00"].map((v) =>
    money(v),
  );
  const floor = Decimal.min(...values);
  const range = Decimal.max(Decimal.max(...values).minus(floor), 1);
  /** Out of 100, with some air on top. */
  const scaled = (value: Decimal) => value.dividedBy(range).times(92).toFixed(1);
  const above = (value: Decimal) => scaled(value.minus(floor));
  const bar = (saved: MoneyString) => {
    const value = money(saved);
    return `--alt:${scaled(value.abs())};--base:${above(Decimal.min(value, 0))}`;
  };
  const [first, last] = [history[0], history.at(-1)];
  const extra = goal === null ? null : money(goal).minus(money(choice.average)).dividedBy(30);

  return html`<div id="objectiu-historia" class="objectiu-historia">
    <div class="objectiu-punts" role="group" aria-label="Punts de partida">
      ${points.map((point) => {
        const on = goal !== null && money(goal).eq(money(point.amount));
        return html`<button
          type="button"
          class="objectiu-punt"
          aria-pressed="${on ? "true" : "false"}"
          hx-get="/e/${code}/estalvi/fragment/objectiu?import=${plain(point.amount)}"
          hx-target="#tria-objectiu"
          hx-swap="outerHTML"
        >
          <span class="t-small t-2">${point.name}</span>
          <span class="t-kpi-sm">${rounded(point.amount)}</span>
          ${
            history.length === 0
              ? ""
              : html`<span class="t-small t-muted">
                  ${
                    hits(point.amount) === 0
                      ? "No l'hauries aconseguit cap mes"
                      : `L'hauries aconseguit ${hits(point.amount)} de ${outOf}`
                  }
                </span>`
          }
        </button>`;
      })}
    </div>
    ${
      first && last
        ? html`<section class="card">
            <div class="card-head">
              <h2 class="t-h2">
                ${
                  goal === null
                    ? "Els últims mesos"
                    : hits(goal) === 0
                      ? `Amb ${rounded(goal)} no hauries arribat a l'objectiu cap mes`
                      : `Amb ${rounded(goal)} hauries arribat a l'objectiu ${hits(goal)} de ${outOf}`
                }
              </h2>
              <span class="t-caption">
                ${capitalized(shortMonth(first.month))} – ${shortMonth(last.month)}
              </span>
            </div>
            <div class="objectiu-mesos" tabindex="0" role="region" aria-label="Estalvi de cada mes">
              <ol style="--mesos:${history.length}">
                ${history.map((row) => {
                  const hit = goal !== null && money(row.saved).gte(money(goal));
                  return html`<li class="${hit ? "is-aconseguit" : ""}">
                    <span class="objectiu-barra${money(row.saved).isNegative() ? " is-negatiu" : ""}" style="${bar(row.saved)}"></span>
                    <span class="t-caption">${tick(`${row.month}-01`)}</span>
                    <span class="t-caption num objectiu-xifra">${rounded(row.saved)}</span>
                  </li>`;
                })}
                <li class="objectiu-ratlla is-zero" style="--base:${above(money("0"))}" aria-hidden="true"></li>
                ${
                  goal === null
                    ? ""
                    : html`<li class="objectiu-ratlla" style="--base:${above(money(goal))}" aria-hidden="true"></li>`
                }
              </ol>
            </div>
            ${
              extra === null
                ? ""
                : html`<p class="card-foot t-small t-2">
                    ${
                      extra.gte(0.5)
                        ? `Per arribar-hi cada mes, hauries de gastar uns ${rounded(toMoneyString(extra))} menys al dia que ara.`
                        : "Hi arribes, de mitjana, sense gastar menys que ara."
                    }
                  </p>`
            }
          </section>`
        : ""
    }
  </div>` as Html;
}

export function GoalPicker(props: GoalPickerProps): Html {
  const { code, choice, goal, typed, error } = props;
  const { history, current } = choice;
  const base = `/e/${code}/estalvi`;
  const differs =
    history.length > 0 && rounded(choice.average) !== rounded(choice.informesAverage);

  return html`<div id="tria-objectiu" class="tria-objectiu">
    ${GoalHistory(props)}
    <form
      class="card card-pad objectiu-forma"
      hx-post="${base}/objectiu"
      hx-target="#tria-objectiu"
      hx-swap="outerHTML"
      hx-disabled-elt="find button"
      hx-disinherit="hx-disabled-elt"
    >
      <div class="field${error ? " is-invalid" : ""}">
        <label class="label" for="objectiu">Objectiu de cada mes, en euros</label>
        <input
          class="input num"
          id="objectiu"
          name="import"
          inputmode="decimal"
          autocomplete="off"
          value="${typed ?? (goal === null ? "" : plain(goal))}"
          ${error ? raw('aria-invalid="true" aria-describedby="objectiu-error"') : ""}
          hx-get="${base}/fragment/objectiu/historia"
          hx-trigger="input changed delay:300ms"
          hx-target="#objectiu-historia"
          hx-swap="outerHTML"
        />
        ${error ? html`<p class="help is-invalid" id="objectiu-error" role="alert">${error}</p>` : ""}
      </div>
      <div class="toolbar">
        ${current === null ? "" : Button({ label: "Deixa-ho com està", variant: "ghost", href: base })}
        ${Button({
          label:
            current === null
              ? `Comença ${inMonth(`${choice.startsOn}-01`)}`
              : "Desa l'objectiu",
          variant: "primary",
          type: "submit",
        })}
      </div>
    </form>
    ${
      differs
        ? Notice({
            icon: "info",
            children: html`<span>
              Informes diu ${rounded(choice.informesAverage)} de mitjana. Allà no es compten els
              traspassos amb altres espais, i el que inverteixes hi surt com a despesa. Aquí
              compta el que queda a l'espai o has invertit.
            </span>`,
          })
        : ""
    }
  </div>` as Html;
}
