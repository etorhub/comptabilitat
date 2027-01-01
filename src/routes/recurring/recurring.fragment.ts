/**
 * Fragments of the recurring series (schedules).
 *
 * Every mutation answers with the pieces it changed out of band, so the
 * switch in a row, "Pausa-ho" in the panel and a candidate's two buttons all
 * leave the sentence, the table and the panel telling the same story.
 */

import { html, raw } from "hono/html";

import type { AmountMode, Cadence } from "../../db/schema/index.ts";
import { Field, Select, type FieldErrors } from "../../components/form.ts";
import { Button, Icon, Merchant, initialOf, safeColor } from "../../components/ui.ts";
import type { Html } from "../../lib/html.ts";
import { balance, estimate, money, monthName, shortDate } from "../../lib/format.ts";
import { money as decimal, type MoneyString } from "../../lib/money.ts";
import { oobAttributes } from "../../lib/oob.ts";
import { todayLocal } from "../../lib/time.ts";
import type { CategoryGroup } from "../../services/categories.ts";
import type { SeriesHistory, SeriesView } from "../../services/recurring-list.ts";
import type { Follow, FoundBill, PickedBill } from "../../services/recurring-pick.ts";
import { ON_TIME_MARGIN_DAYS } from "../../services/recurring.ts";
import { monthlyNet } from "../../services/recurring-list.ts";
import type { CreateSeriesInput } from "./recurring.schema.ts";

export const CADENCES: Record<Cadence, string> = {
  weekly: "Setmanal",
  biweekly: "Quinzenal",
  monthly: "Mensual",
  bimonthly: "Bimensual",
  quarterly: "Trimestral",
  semiannual: "Semestral",
  annual: "Anual",
};

const MODES: Record<AmountMode, { label: string; caption: string }> = {
  exact: { label: "Fix", caption: "fix" },
  average: { label: "Mitjana", caption: "mitjana" },
  last: { label: "L'últim", caption: "l'últim" },
};

/** What "seguits" counts, per cadence, in the reason a candidate was found. */
const RUN_UNITS: Record<Cadence, string> = {
  weekly: "setmanes seguides",
  biweekly: "cobraments quinzenals",
  monthly: "mesos seguits",
  bimonthly: "cobraments bimensuals",
  quarterly: "cobraments trimestrals",
  semiannual: "cobraments semestrals",
  annual: "cobraments anuals",
};

const NO_HISTORY: SeriesHistory = { charges: [], usualDay: null };

const base = (code: string, id: number) => `/e/${code}/recurrents/${id}`;
const pageUrl = (code: string, selected: number | null) =>
  `/e/${code}/previsio/recurrents${selected === null ? "" : `?serie=${selected}`}`;

/**
 * Never which espai: whoever reads this may have no access to it, and must not
 * learn that it exists.
 */
function categoryText(series: SeriesView): string {
  if (!series.isContribution) return series.categoryName ?? "";
  return decimal(series.expectedAmount).isPositive()
    ? "Aportació d'un altre espai"
    : "Aportació a un altre espai";
}

function dayOf(value: string): number {
  return Number(value.slice(8, 10));
}

function lateText(days: number): string {
  return days === 1 ? "1 dia tard" : `${days} dies tard`;
}

/** The six dots: green on time, amber late, hollow for a charge that has not happened yet. */
function Dots(props: { history: SeriesHistory; total: number }): Html {
  const charges = props.history.charges.toReversed();
  const late = charges.filter((c) => c.late).length;
  const hollow = Math.max(0, props.total - charges.length);
  const label =
    late === 0
      ? `${charges.length} de ${props.total} a temps`
      : `${charges.length - late} a temps, ${late} amb retard`;
  return html`<span class="hist" role="img" aria-label="${label}"
    >${charges.map((c) => html`<span class="hd${c.late ? " late" : ""}"></span>`)}${Array.from(
      { length: hollow },
      () => html`<span class="hd new"></span>`,
    )}</span
  >` as Html;
}

function Amt(value: string): Html {
  const positive = decimal(value).isPositive();
  return html`<span class="amt num${positive ? " pos" : ""}">${money(value)}</span>` as Html;
}

export function Summary({
  series,
  oob = false,
}: {
  series: SeriesView[];
  oob?: boolean;
}): Html {
  const { income, expense } = monthlyNet(series);
  return html`<div
    ${oobAttributes("resum-recurrents", oob)}
    style="display: flex; flex-direction: column; gap: 4px; padding: 8px 0 4px"
  >
    <p class="rc-answer">
      Cada mes entren <span class="num rc-in">${money(income)}</span> i en
      surten <span class="num">${money(expense)}</span> que ja saps que vindran.
    </p>
    <p class="t-body t-muted">
      Els recurrents confirmats entren a la previsió amb la seva data; la resta de la despesa hi
      entra com a mitjana diària.
    </p>
  </div>` as Html;
}

export function Candidates({
  code,
  series,
  histories,
  canEdit,
  oob = false,
}: {
  code: string;
  series: SeriesView[];
  histories: Map<number, SeriesHistory>;
  canEdit: boolean;
  oob?: boolean;
}): Html {
  return html`<div ${oobAttributes("taula-recurrents-propostes", oob)}>
    ${
      series.length === 0
        ? ""
        : html`<section class="card" aria-label="Detectat, per confirmar">
          <div class="card-head">
            <div style="display: flex; align-items: center; gap: 10px">
              <span class="sev sev-info">${Icon("repeat")}</span>
              <h2 class="t-h3" style="font-size: 16px">Sembla recurrent</h2>
            </div>
            <span class="t-caption">Detectat per l'anàlisi d'aquesta nit</span>
          </div>
          ${series.map((item) => {
            const history = histories.get(item.id) ?? NO_HISTORY;
            const day = item.nextExpectedDate ? dayOf(item.nextExpectedDate) : null;
            return html`<div class="rc-candidate">
              <span class="av">${initialOf(item.label)}</span>
              <div class="m-body" style="flex: 1 1 240px">
                <span class="m-name">${item.label}</span>
                <span class="m-meta"
                  >${String(item.occurrencesCount)} ${RUN_UNITS[item.cadence]}${
                    day === null ? "" : `, cap al dia ${day}`
                  }
                  · ${categoryText(item)}</span
                >
              </div>
              ${Dots({ history, total: Math.max(history.charges.length, 3) })}
              <span style="width: 96px; text-align: right">${Amt(item.expectedAmount)}</span>
              ${
                canEdit
                  ? html`<div class="toolbar">
                    ${Button({
                      label: "És recurrent",
                      variant: "primary",
                      size: "sm",
                      attributes: html`hx-post="${base(code, item.id)}/confirma" hx-swap="none"`,
                    })}
                    ${Button({
                      label: "No ho és",
                      variant: "ghost",
                      size: "sm",
                      attributes: html`hx-post="${base(code, item.id)}/descarta" hx-swap="none"`,
                    })}
                  </div>`
                  : ""
              }
            </div>`;
          })}
        </section>`
    }
  </div>` as Html;
}

export interface ConfirmedProps {
  code: string;
  series: SeriesView[];
  discarded: SeriesView[];
  /** Keeps the list open after one is taken back, so the next is at hand. */
  discardedOpen?: boolean;
  histories: Map<number, SeriesHistory>;
  canEdit: boolean;
  selected: number | null;
  /** The next bill of each category that Subministraments forecasts. */
  utilities: Map<number, MoneyString>;
  oob?: boolean;
}

/** The confirmed table, its net line and the collapsed discarded ones. */
export function Confirmed({
  code,
  series,
  discarded,
  discardedOpen = false,
  histories,
  canEdit,
  selected,
  utilities,
  oob = false,
}: ConfirmedProps): Html {
  const { net } = monthlyNet(series);
  return html`<div ${oobAttributes("taula-recurrents-actives", oob)}>
    ${
      series.length === 0
        ? html`<p class="t-body t-muted" style="padding: 20px">
          Encara no hi ha cap rebut confirmat. Confirma el que et proposem o afegeix-ne un a mà.
        </p>`
        : html`<div class="tbl-wrap" tabindex="0" role="region" aria-label="Recurrents confirmats">
          <table class="tbl rc-tbl">
            <thead>
              <tr>
                <th scope="col" style="width: 32%">Moviment</th>
                <th scope="col" style="width: 18%">Cada</th>
                <th scope="col" class="r" style="width: 16%">Import</th>
                <th scope="col" style="width: 11%">Proper</th>
                <th scope="col" style="width: 13%">Últims 6</th>
                <th scope="col" class="r" style="width: 10%">Previsió</th>
              </tr>
            </thead>
            <tbody>
              ${series.map((item) =>
                ConfirmedRow({
                  code,
                  series: item,
                  history: histories.get(item.id) ?? NO_HISTORY,
                  canEdit,
                  selected: selected === item.id,
                  selectedId: selected,
                  utility: utilities.get(item.categoryId),
                }),
              )}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" style="text-align: left; padding-left: 20px">Net cada mes</th>
                <td></td>
                <td class="r">${Amt(net)}</td>
                <td></td>
                <td></td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>`
    }
    ${
      discarded.length === 0
        ? ""
        : html`<details class="rc-discarded" ${discardedOpen ? raw("open") : ""}>
          <summary class="card-foot">
            <span class="t-caption"
              >${String(discarded.length)} ${discarded.length === 1 ? "descartat" : "descartats"}:
              no entren a la previsió ni generen avisos.</span
            >
            <span class="btn btn-ghost btn-sm">Mostra'ls</span>
          </summary>
          <ul class="rc-discarded-list">
            ${discarded.map(
              (item) =>
                html`<li>
                  <div class="m-body">
                    <span class="m-name">${item.label}</span>
                    <span class="t-caption">${categoryText(item)}</span>
                  </div>
                  ${Amt(item.expectedAmount)}
                  ${
                    canEdit
                      ? Button({
                          label: "Recupera",
                          size: "sm",
                          ariaLabel: `Recupera «${item.label}»`,
                          attributes: html`hx-post="${base(code, item.id)}/recupera" hx-swap="none" hx-vals='${raw(
                            JSON.stringify({
                              serie: selected === null ? "" : String(selected),
                            }),
                          )}'`,
                        })
                      : ""
                  }
                </li>`,
            )}
          </ul>
        </details>`
    }
  </div>` as Html;
}

function ConfirmedRow({
  code,
  series,
  history,
  canEdit,
  selected,
  selectedId,
  utility,
}: {
  code: string;
  utility: MoneyString | undefined;
  series: SeriesView;
  history: SeriesHistory;
  canEdit: boolean;
  selected: boolean;
  selectedId: number | null;
}): Html {
  const day = history.usualDay;
  return html`<tr id="serie-${series.id}" class="${selected ? "is-selected" : ""}">
    <td>
      <a
        class="rc-open"
        href="${pageUrl(code, series.id)}"
        hx-get="${base(code, series.id)}/fragment/detall"
        hx-swap="none"
        aria-label="Mostra el detall de ${series.label}"
        ${selected ? raw('aria-current="true"') : ""}
      >
        ${Merchant({
          title: series.label,
          meta: html`<span
              class="dot"
              style="background: ${safeColor(series.categoryColor ?? undefined) ?? "var(--ink-4)"}"
            ></span
            >${categoryText(series)}`,
        })}
      </a>
    </td>
    <td class="t-2">${CADENCES[series.cadence]}${day === null ? "" : `, dia ${day}`}</td>
    <td class="r">
      ${Amt(series.expectedAmount)}
      <div class="t-caption">
        ${
          utility !== undefined &&
          series.includeInForecast &&
          decimal(series.expectedAmount).isNegative()
            ? html`<a href="/e/${code}/subministraments/${String(series.categoryId)}"
                >propera, ${estimate(utility)}</a
              >`
            : MODES[series.amountMode].caption
        }
      </div>
    </td>
    <td class="num t-2">
      ${series.nextExpectedDate ? shortDate(series.nextExpectedDate) : "—"}
    </td>
    <td>${Dots({ history, total: 6 })}</td>
    <td class="r">${Switch({ code, series, canEdit, selectedId })}</td>
  </tr>` as Html;
}

function Switch({
  code,
  series,
  canEdit,
  selectedId,
}: {
  code: string;
  series: SeriesView;
  canEdit: boolean;
  selectedId: number | null;
}): Html {
  const on = series.includeInForecast;
  return html`<button
    type="button"
    class="sw${on ? " is-on" : ""}"
    role="switch"
    aria-checked="${on ? "true" : "false"}"
    aria-label="Inclou ${series.label} a la previsió"
    ${
      canEdit
        ? raw(
            `hx-post="${base(code, series.id)}/previsio" hx-swap="none" hx-vals='${JSON.stringify(
              {
                inclou: on ? "0" : "1",
                serie: selectedId === null ? "" : String(selectedId),
              },
            )}'`,
          )
        : raw("disabled")
    }
  ></button>` as Html;
}

/** The detail panel, or the line that asks for a choice. */
export function Detail({
  code,
  series,
  history,
  canEdit,
  oob = false,
}: {
  code: string;
  series: SeriesView | null;
  history: SeriesHistory;
  canEdit: boolean;
  oob?: boolean;
}): Html {
  if (series === null) {
    return html`<aside
      ${oobAttributes("detall-recurrent", oob)}
      class="card rc-detail"
      aria-label="Detall del recurrent"
    >
      <p class="t-body t-muted" style="padding: 20px">
        Tria un recurrent per veure'n el detall.
      </p>
    </aside>` as Html;
  }

  const url = base(code, series.id);
  const paused = !series.includeInForecast;
  const since = `${monthName(series.firstSeenDate)} del ${series.firstSeenDate.slice(0, 4)}`;
  const settings = (extra: string) =>
    raw(`hx-post="${url}/ajusta" hx-swap="none" hx-include="[name=cadence]" ${extra}`);

  return html`<aside
    ${oobAttributes("detall-recurrent", oob)}
    class="card rc-detail"
    aria-label="Detall del recurrent"
  >
    <div style="display: flex; align-items: flex-start; gap: 12px; padding: 18px 20px 16px">
      <span class="av av-lg">${initialOf(series.label)}</span>
      <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px">
        <span class="t-h3" style="font-size: 16px">${series.label}</span>
        <span class="t-caption">${categoryText(series)} · des de ${since}</span>
      </div>
      ${Button({
        icon: "x",
        variant: "ghost",
        size: "sm",
        ariaLabel: "Tanca el detall",
        attributes: html`hx-get="/e/${code}/recurrents/fragment/detall" hx-swap="none"`,
      })}
    </div>
    <div class="rc-sec">
      <div class="rc-kv">
        <label class="label" for="rc-cadence">Cada</label>
        <select
          class="select"
          id="rc-cadence"
          name="cadence"
          style="width: 150px"
          aria-label="Freqüència"
          ${canEdit ? settings(`hx-vals='{"amount_mode":"${series.amountMode}"}'`) : raw("disabled")}
        >
          ${(Object.keys(CADENCES) as Cadence[]).map(
            (c) =>
              html`<option value="${c}" ${c === series.cadence ? raw("selected") : ""}>
                ${CADENCES[c]}
              </option>`,
          )}
        </select>
      </div>
      <div class="rc-kv">
        <span class="label">Dia</span>
        <span class="t-small"
          >${
            history.usualDay === null
              ? `cada ${series.intervalDays} dies`
              : `cap al ${history.usualDay}, amb marge de ${ON_TIME_MARGIN_DAYS} dies`
          }</span
        >
      </div>
      <div class="rc-kv" style="align-items: start">
        <span class="label" style="padding-top: 6px">Import previst</span>
        <div style="display: flex; flex-direction: column; gap: 6px">
          <span class="seg" role="group" aria-label="Import previst">
            ${(Object.keys(MODES) as AmountMode[]).map(
              (mode) =>
                html`<button
                  type="button"
                  class="${mode === series.amountMode ? "is-active" : ""}"
                  aria-pressed="${mode === series.amountMode ? "true" : "false"}"
                  ${canEdit ? settings(`hx-vals='{"amount_mode":"${mode}"}'`) : raw("disabled")}
                >
                  ${MODES[mode].label}
                </button>`,
            )}
          </span>
          <span class="t-caption"
            >${money(decimal(series.expectedAmount).abs().toFixed(2))} · ${String(
              series.occurrencesCount,
            )} cobraments</span
          >
          ${
            canEdit && series.amountMode === "exact"
              ? html`<form
                class="fila-accions"
                hx-post="${url}/import"
                hx-swap="none"
              >
                <input
                  class="input"
                  type="text"
                  name="amount"
                  inputmode="decimal"
                  value="${decimal(series.expectedAmount).abs().toFixed(2)}"
                  aria-label="Import de ${series.label}"
                  style="width: 110px"
                />
                ${Button({ label: "Desa", size: "sm", type: "submit" })}
              </form>`
              : ""
          }
        </div>
      </div>
    </div>
    ${series.isContribution ? "" : Following({ url, series, canEdit })}
    <div class="rc-sec">
      <span class="t-overline">Avisa'm</span>
      <label class="check t-small"
        ><input type="checkbox" ${paused ? "" : raw("checked")} disabled />Si no ha arribat 3 dies
        després</label
      >
      ${
        series.byAmount
          ? ""
          : html`<label class="check t-small"
              ><input type="checkbox" ${paused ? "" : raw("checked")} disabled />Si l'import canvia
              més d'un 20 %</label
            >`
      }
    </div>
    <div class="rc-sec" style="gap: 2px">
      <span class="t-overline" style="padding-bottom: 6px">Últims cobraments</span>
      ${
        history.charges.length === 0
          ? html`<span class="t-small t-muted">Encara no hi ha cap moviment enllaçat.</span>`
          : history.charges.map(
              (charge) =>
                html`<div class="rc-hist">
                  <span style="display: inline-flex; align-items: center; gap: 6px">
                    ${shortDate(charge.day)}
                    ${
                      charge.late
                        ? html`<span class="pill pill-warn" style="height: 20px"
                            >${lateText(charge.daysLate)}</span
                          >`
                        : ""
                    }
                  </span>
                  ${Amt(charge.amount)}
                </div>`,
            )
      }
    </div>
    ${
      canEdit
        ? html`<div class="rc-sec" style="flex-direction: row; gap: 8px">
          ${Button({
            label: paused ? "Represa-ho" : "Pausa-ho",
            size: "sm",
            attributes: html`hx-post="${url}/previsio" hx-swap="none" hx-vals='${raw(
              JSON.stringify({ inclou: paused ? "1" : "0", serie: String(series.id) }),
            )}'`,
          })}
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            style="color: var(--neg)"
            hx-post="${url}/descarta"
            hx-swap="none"
            hx-vals='${raw(JSON.stringify({ serie: String(series.id) }))}'
            hx-confirm="Vols descartar «${series.label}»? Deixarà d'entrar a la previsió i de generar avisos."
          >
            Ja no és recurrent
          </button>
        </div>`
        : ""
    }
  </aside>` as Html;
}

/** Which charges it takes: the whole merchant, or only those of its amount. */
function Following({
  url,
  series,
  canEdit,
}: {
  url: string;
  series: SeriesView;
  canEdit: boolean;
}): Html {
  const options = [
    { value: "tots", label: "Tots", on: !series.byAmount },
    { value: "import", label: "Import semblant", on: series.byAmount },
  ];
  return html`<div class="rc-sec">
    <div class="rc-kv" style="align-items: start">
      <span class="label" style="padding-top: 6px">Segueix</span>
      <div style="display: flex; flex-direction: column; gap: 6px">
        <span class="seg" role="group" aria-label="Càrrecs que segueix">
          ${options.map(
            ({ value, label, on }) =>
              html`<button
                type="button"
                class="${on ? "is-active" : ""}"
                aria-pressed="${on ? "true" : "false"}"
                ${
                  canEdit
                    ? raw(
                        `hx-post="${url}/segueix" hx-swap="none" hx-vals='{"segueix":"${value}"}'`,
                      )
                    : raw("disabled")
                }
              >
                ${label}
              </button>`,
          )}
        </span>
        <span class="t-caption"
          >${
            series.byAmount
              ? "Només els càrrecs que s'assemblen a l'últim. Si l'import canvia més d'un 20 %, constarà com a no arribat."
              : "Tots els càrrecs del mateix comerç i categoria."
          }</span
        >
      </div>
    </div>
  </div>` as Html;
}

export interface CreateFormProps {
  code: string;
  groups: CategoryGroup[];
  /** The bill it is filled from. Without one, the form starts empty under the search. */
  picked?: PickedBill | null;
  follow?: Follow | undefined;
  values?: Partial<CreateSeriesInput> & { amount?: string };
  errors?: FieldErrors;
}

function categoryChoices(groups: CategoryGroup[], picked: PickedBill | null) {
  if (picked?.categoryId != null) {
    // The movement has one already, and nothing here changes a movement.
    return {
      value: picked.categoryId,
      options: [{ value: picked.categoryId, text: picked.categoryName ?? "" }],
    };
  }
  return {
    empty: "Tria’n una",
    groups: groups.map((g) => ({
      tag: g.tag,
      options: g.options.map((o) => ({ value: o.value, text: o.text })),
    })),
  };
}

/**
 * The panel of "Afegeix-ne un": the search among the movements and the form,
 * which is filled from the one that is picked or written by hand.
 */
export function CreateForm(props: CreateFormProps): Html {
  const { code, groups, values = {}, errors } = props;
  const picked = props.picked ?? null;
  const income = picked !== null && decimal(picked.amount).isPositive();
  const directions = [
    { value: "out", text: "Despesa" },
    { value: "in", text: "Ingrés" },
  ];
  return html`<div id="recurrent-nou">
    ${picked === null ? PickSearch(code) : Picked(code, picked, props.follow ?? picked.follow)}
    <form
      id="rc-nou-forma"
      class="rc-new-fields"
      hx-post="/e/${code}/recurrents"
      hx-target="#recurrent-nou"
      hx-swap="outerHTML"
    >
      ${
        picked === null
          ? ""
          : html`<input type="hidden" name="moviment" value="${picked.transactionId}" />`
      }
      ${Field({
        name: "label",
        tag: "Nom",
        value: values.label ?? picked?.label ?? "",
        errors,
        required: true,
        maxlength: 200,
      })}
      ${Select({
        name: "category_id",
        tag: "Categoria",
        value: values.category_id ?? "",
        errors,
        ...categoryChoices(groups, picked),
      })}
      ${Select({
        name: "cadence",
        tag: "Cada",
        value: values.cadence ?? picked?.cadence ?? "monthly",
        options: (Object.keys(CADENCES) as Cadence[]).map((c) => ({
          value: c,
          text: CADENCES[c],
        })),
        errors,
      })}
      ${Field({
        name: "amount",
        tag: "Import",
        value: values.amount ?? (picked ? decimal(picked.amount).abs().toFixed(2) : ""),
        errors,
        required: true,
        step: "0.01",
        placeholder: "12.99",
      })}
      ${Select({
        name: "sentit",
        tag: "Sentit",
        value: picked === null ? (values.sentit ?? "out") : income ? "in" : "out",
        options:
          picked === null
            ? directions
            : directions.filter(({ value }) => (value === "in") === income),
        errors,
      })}
      ${Field({
        name: "next_expected_date",
        tag: "Propera data",
        type: "date",
        value: values.next_expected_date ?? picked?.nextDate ?? todayLocal(),
        errors,
        required: true,
      })}
      <button type="submit" class="btn btn-primary">Afegeix</button>
    </form>
  </div>` as Html;
}

function PickSearch(code: string): Html {
  return html`<div class="rc-pick">
    <label class="label" for="rc-cerca">Busca'l entre els teus moviments</label>
    <input
      class="input"
      type="search"
      id="rc-cerca"
      name="q"
      autocomplete="off"
      maxlength="200"
      placeholder="Comerç, import, data, categoria…"
      hx-get="/e/${code}/recurrents/fragment/cerca"
      hx-trigger="input changed delay:250ms, search"
      hx-target="#rc-trobats"
      hx-sync="this:replace"
    />
    <div id="rc-trobats" aria-live="polite"></div>
    <p class="t-caption">O escriu-lo a mà:</p>
  </div>` as Html;
}

function Picked(code: string, bill: PickedBill, follow: Follow): Html {
  const n = bill.charges[bill.follow].length;
  return html`<div class="rc-pick">
    <div class="rc-picked">
      <span class="t-small"
        >${
          bill.canChoose
            ? "Quins càrrecs ha de seguir?"
            : n === 1
              ? "S'hi enllaçarà el càrrec que has triat."
              : `S'hi enllaçaran els ${n} càrrecs que ja en tens.`
        }</span
      >
      ${Button({
        label: "Tria'n un altre",
        variant: "ghost",
        size: "sm",
        attributes: html`hx-get="/e/${code}/recurrents/fragment/nou" hx-target="#recurrent-nou" hx-swap="outerHTML"`,
      })}
    </div>
    ${
      bill.canChoose
        ? (["tots", "import"] as const).map(
            (value) =>
              html`<label class="check t-small"
                ><input
                  type="radio"
                  name="segueix"
                  value="${value}"
                  form="rc-nou-forma"
                  ${value === follow ? raw("checked") : ""}
                />${
                  value === "tots"
                    ? "Tots els del comerç"
                    : `Només els d'uns ${about(bill.amount)}`
                }
                (${bill.charges[value].length})</label
              >`,
          )
        : ""
    }
    ${
      bill.narrows === null
        ? ""
        : html`<p class="t-caption">
            «${bill.narrows.label}» és del mateix comerç. A partir d'ara seguirà només els càrrecs
            d'uns ${about(bill.narrows.amount)}.
          </p>`
    }
  </div>` as Html;
}

const about = (amount: MoneyString) => balance(decimal(amount).abs().toFixed(2));

/** What the search found, each result with its last charge. */
export function FoundBills({
  code,
  query,
  bills,
}: {
  code: string;
  query: string;
  bills: FoundBill[];
}): Html {
  if (query === "") return html`` as Html;
  if (bills.length === 0) {
    return html`<p class="t-small t-muted">Cap moviment per «${query}».</p>` as Html;
  }
  return html`<ul class="llista-neta">
    ${bills.map((bill) => {
      const inside = html`<span class="av">${initialOf(bill.label)}</span>
        <span class="m-body">
          <span class="m-name">${bill.label}</span>
          <span class="m-meta"
            >${
              bill.series === null
                ? `${bill.count === 1 ? "" : `${bill.count} càrrecs · `}${shortDate(bill.day)} · ${bill.categoryName ?? "Sense categoria"}`
                : `Ja és a «${bill.series.label}»`
            }</span
          >
        </span>
        ${Amt(bill.amount)}`;
      return html`<li>
        ${
          bill.series === null
            ? html`<button
                type="button"
                class="cerca-op"
                hx-get="/e/${code}/recurrents/fragment/nou?moviment=${bill.transactionId}"
                hx-target="#recurrent-nou"
                hx-swap="outerHTML"
              >
                ${inside}
              </button>`
            : html`<a class="cerca-op" href="${pageUrl(code, bill.series.id)}">${inside}</a>`
        }
      </li>`;
    })}
  </ul>` as Html;
}
