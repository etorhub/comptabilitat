/**
 * The pieces of Subministraments that change on their own: the charts, the
 * bills with their consumption, and the list of what is followed.
 */

import { html } from "hono/html";

import { fieldError, FormError, Select, type FieldErrors } from "../../components/form.ts";
import { Button, Icon, StatusPill, type IconName } from "../../components/ui.ts";
import type { UtilityUnit } from "../../db/schema/index.ts";
import {
  balance,
  estimate,
  money as signed,
  monthName,
  onDay,
  percentChange,
  price,
  quantity,
  shortDate,
} from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { jsonScript } from "../../lib/http.ts";
import { money, toChartNumber, type MoneyString } from "../../lib/money.ts";
import { oobAttributes } from "../../lib/oob.ts";
import { shownBills, type UtilityView } from "../../services/utilities.ts";
import {
  expectedOf,
  hasSpiked,
  shiftMonths,
  unitPrice,
  yearBefore,
  type Bill,
  type Doubt,
  type Reasons,
} from "../../services/utility-rules.ts";

import { parseQuantity } from "./utilities.schema.ts";

export type BillView = "detall" | "consums";

export interface UtilityProps {
  code: string;
  canEdit: boolean;
  utility: UtilityView;
  today: string;
}

export const baseOf = (code: string) => `/e/${code}/subministraments`;
export const urlOf = ({ code, utility }: Pick<UtilityProps, "code" | "utility">) =>
  `${baseOf(code)}/${utility.categoryId}`;

const ICON_WORDS: [IconName, RegExp][] = [
  ["bolt", /electric|llum/],
  ["flame", /gas/],
  ["drop", /aigua/],
];

export function utilityIcon(slug: string): IconName {
  return ICON_WORDS.find(([, words]) => words.test(slug))?.[0] ?? "repeat";
}

/** «d'electricitat», «de gas». */
export function ofUtility(name: string): string {
  const lower = name.toLocaleLowerCase("ca");
  return /^h?[aeiouàèéíòóú]/.test(lower) ? `d'${lower}` : `de ${lower}`;
}

/** «Endesa Energia XXI», without its legal form. */
export const companyName = (name: string) => name.replace(/,?\s+S\.?[AL]\.?U?\.?$/i, "");

export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const pace = (every: number) => (every === 1 ? "cada mes" : `cada ${every} mesos`);

const number = (value: string | null | undefined) =>
  value === null || value === undefined ? null : toChartNumber(value);

// --- Charts ----------------------------------------------------------------

export function Legend(withForecast = true): Html {
  return html`<div class="subm-llegenda t-caption">
    <span><i class="is-ara"></i>Aquest any</span>
    <span><i class="is-abans"></i>Un any abans</span>
    ${withForecast ? html`<span><i class="is-previst"></i>Previst</span>` : ""}
  </div>` as Html;
}

/** Each bill of the last year beside its own a year before, and the ones to come. */
export function UtilityChart(props: {
  id: string;
  utility: UtilityView;
  today: string;
  what: "euros" | "quantity";
  height: number;
  /** How many of the bills to come. */
  ahead: number;
}): Html {
  const { id, utility, today, what, height, ahead } = props;
  const { bills, every, coming, name, unit } = utility;
  const read = (bill: Bill | null) =>
    bill === null ? null : number(what === "euros" ? bill.amount : bill.quantity);
  const recent = bills.filter((bill) => bill.day > shiftMonths(today, -12));
  const last = recent.at(-1);
  const next = coming[0];

  const points = [
    ...recent.map((bill) => ({
      day: bill.day,
      now: read(bill),
      before: read(yearBefore(bills, bill.day, every)),
      expected: null,
      low: null,
      high: null,
    })),
    ...coming.slice(0, ahead).map((bill) => ({
      day: bill.day,
      now: null,
      before: read(yearBefore(bills, bill.day, every)),
      expected: what === "euros" ? number(bill.amount) : null,
      low: what === "euros" ? number(bill.low) : null,
      high: what === "euros" ? number(bill.high) : null,
    })),
  ];
  const label =
    what === "euros"
      ? `Import de les factures ${ofUtility(name)} dels últims 12 mesos, comparat amb un any abans.${
          last ? ` L'última és de ${balance(last.amount)}.` : ""
        }${next ? ` La propera, d'uns ${estimate(next.amount).slice(2)}.` : ""}`
      : `Consum de les factures ${ofUtility(name)} dels últims 12 mesos, en ${unit ?? ""}, comparat amb un any abans.`;

  return html`<div
    data-grafic="subministrament"
    id="${id}"
    class="grafic subm-grafic"
    style="--alçada:${String(height)}px"
    role="img"
    aria-label="${label}"
  >
    ${jsonScript(`${id}-dades`, { unit: what === "euros" ? "€" : unit, points })}
  </div>` as Html;
}

export function ChartsCard({ utility, today }: UtilityProps, oob = false): Html {
  const measured = utility.bills.some((bill) => bill.quantity !== null);
  const chart = (what: "euros" | "quantity") =>
    UtilityChart({
      id: `grafic-${what === "euros" ? "euros" : "consum"}`,
      utility,
      today,
      what,
      height: 220,
      ahead: Math.max(1, Math.round(3 / utility.every)),
    });

  return html`<section class="card" ${oobAttributes("grafics-subministrament", oob)}>
    <div class="card-head">
      <h2 class="t-h2">${measured ? "Què pagues i què consumeixes" : "Què pagues"}</h2>
      ${Legend()}
    </div>
    <div class="card-pad subm-dibuix">
      ${measured ? html`<h3 class="t-h3">Euros per factura</h3>` : ""} ${chart("euros")}
    </div>
    ${
      measured
        ? html`<div class="card-pad subm-dibuix">
            <h3 class="t-h3">Consum, en ${utility.unit}</h3>
            ${chart("quantity")}
          </div>`
        : ""
    }
  </section>` as Html;
}

// --- Why it changed --------------------------------------------------------

export const Line = (label: string, amount: string, total = false): Html =>
  html`<div class="previsio-compte${total ? " is-total" : ""}">
    <span>${label}</span><span class="amt num">${amount}</span>
  </div>` as Html;

/** The part of the change this one is, out of the largest of them. */
function Reason(label: string, amount: MoneyString, largest: string, sub: string): Html {
  const share = money(largest).isZero()
    ? 0
    : money(amount).abs().dividedBy(largest).times(100).round().toNumber();
  return html`<div class="subm-motiu">
    ${Line(label, signed(amount))}
    <div class="bar" aria-hidden="true"><span style="width:${String(share)}%"></span></div>
    <span class="t-caption">${sub}</span>
  </div>` as Html;
}

const more = (value: MoneyString) => !money(value).isNegative();

function ReasonList(props: {
  why: Reasons;
  now: Bill;
  before: Bill;
  unit: UtilityUnit | null;
}): Html {
  const { why, now, before, unit } = props;
  const largest = [why.consumption, why.price, why.rest]
    .map((part) => money(part).abs())
    .reduce((a, b) => (a.gt(b) ? a : b))
    .toFixed();
  return html`${Reason(
    more(why.consumption) ? "Has consumit més" : "Has consumit menys",
    why.consumption,
    largest,
    `${quantity(now.quantity)} ${unit ?? ""}, fa un any ${quantity(before.quantity)}`,
  )}
    ${Reason(
      `El ${unit ?? ""} és més ${more(why.price) ? "car" : "barat"}`,
      why.price,
      largest,
      `${price(unitPrice(now))} en comptes de ${price(unitPrice(before))}`,
    )}
    ${Reason("Part fixa i impostos", why.rest, largest, "tot el que no és l'energia")}
    <hr class="divider" />
    ${Line("En total", signed(why.total), true)}` as Html;
}

/** What is missing to split the change, and where to write it. */
function MissingReading(props: UtilityProps, now: Bill, before: Bill): Html {
  const { canEdit, utility } = props;
  const both = now.quantity !== null && before.quantity !== null;
  const base = urlOf(props);
  const lacking = [now, before].find((bill) => bill.quantity === null || bill.energy === null);
  return html`${
    both
      ? Line(
          "Consum",
          `${signed(money(now.quantity).minus(money(before.quantity)))
            .replace(/,00\s€$/, "")
            .replace(/\s€$/, "")} ${utility.unit ?? ""}`,
        )
      : ""
  }
    <p class="t-small t-2">
      ${
        both
          ? "Amb el que va costar l'energia a les dues factures et direm quant és pel preu."
          : "Amb el consum d'aquesta factura i el de fa un any et direm si és perquè consumeixes més o perquè és més car."
      }
    </p>
    ${
      canEdit && lacking
        ? Button({
            label: `Apunta la ${onDay(lacking.day, "del")} del ${lacking.day.slice(0, 4)}`,
            size: "sm",
            href: `${base}/factures/${lacking.id}`,
          })
        : ""
    }` as Html;
}

export function ReasonsCard(props: UtilityProps, oob = false): Html {
  const { utility } = props;
  const last = utility.last;
  // The card stays, empty and hidden, so that a later swap has where to go.
  if (!last?.before || utility.unit === null) {
    return html`<section hidden ${oobAttributes("motius-subministrament", oob)}></section>` as Html;
  }
  const { bill, before, reasons } = last;
  const up = money(bill.amount).gte(before.amount);

  return html`<section class="card card-pad previsio-calcul" ${oobAttributes("motius-subministrament", oob)}>
    <div>
      <h2 class="t-h3">Per què ha ${up ? "pujat" : "baixat"}</h2>
      <p class="t-caption">
        ${capitalized(monthName(bill.day))} del ${bill.day.slice(0, 4)}, comparat amb
        ${monthName(before.day)} del ${before.day.slice(0, 4)}
      </p>
    </div>
    ${
      reasons
        ? ReasonList({ why: reasons, now: bill, before, unit: utility.unit })
        : MissingReading(props, bill, before)
    }
  </section>` as Html;
}

// --- The bills -------------------------------------------------------------

/** What the server made of the last thing typed on a bill. */
export interface Typed {
  consum?: string;
  energia?: string;
  saved?: boolean;
  doubt?: Doubt;
  errors?: FieldErrors;
}

/** Digits as they go in a box: a decimal comma and no thousands. */
export const inBox = (value: string | null, decimals?: number) =>
  value === null
    ? ""
    : (decimals === undefined
        ? money(value).toFixed()
        : money(value).toFixed(decimals)
      ).replace(".", ",");

export function doubtText(
  doubt: Doubt,
  bill: Bill,
  unit: UtilityUnit | null,
  typed: string,
): string {
  const times = Math.round(doubt.times);
  const amount = quantity(parseQuantity(typed) ?? typed);
  return `${amount} ${unit ?? ""} és ${times === 10 ? "deu" : times} vegades més que l'habitual d'un ${monthName(bill.day)}.`;
}

/** The last cell: the price that comes out, and whether it has been saved. */
export function BillResult(
  props: UtilityProps & { view: BillView },
  bill: Bill,
  typed?: Typed,
): Html {
  const { utility } = props;
  const url = `${urlOf(props)}/factures/${bill.id}`;
  const error = fieldError(typed?.errors, "consum") ?? fieldError(typed?.errors, "energia");
  if (error !== undefined) {
    return html`<span class="help is-invalid" role="alert">${error}</span>` as Html;
  }
  if (typed?.doubt) {
    const { instead } = typed.doubt;
    const fix = (label: string, values: Record<string, string>, ghost = false) =>
      Button({
        label,
        size: "sm",
        variant: ghost ? "ghost" : undefined,
        attributes: html` hx-post="${url}/fila"
        hx-target="closest tr"
        hx-swap="outerHTML"
        hx-include="closest tr"
        hx-vals="${JSON.stringify({ confirmat: "1", vista: props.view, ...values })}"` as Html,
      });
    return html`<div class="subm-dubte" role="alert">
      <span>
        ${Icon("alert", "sm")}
        ${doubtText(typed.doubt, bill, utility.unit, typed.consum ?? "")}
        ${instead === null ? "És correcte?" : "Hi sobra un zero?"} Encara no s'ha desat.
      </span>
      <div class="toolbar">
        ${instead === null ? "" : fix(`Posa-hi ${instead}`, { consum: instead })}
        ${fix("És correcte", {}, true)}
      </div>
    </div>` as Html;
  }
  const cost = unitPrice(bill);
  return html`<span class="num">${cost === null ? "–" : price(cost)}</span>
    ${
      typed?.saved
        ? html`<span class="subm-desat t-caption" role="status">${Icon("check", "xs")}Desat</span>`
        : ""
    }` as Html;
}

export function BillRow(
  props: UtilityProps & { view: BillView },
  bill: Bill,
  typed?: Typed,
): Html {
  const { canEdit, utility, view } = props;
  const { bills, every, unit, alertPct } = utility;
  const url = `${urlOf(props)}/factures/${bill.id}`;
  const before = yearBefore(bills, bill.day, every);
  const day = shortDate(bill.day);

  const box = (name: "consum" | "energia", value: string, label: string, sign: string) =>
    html`<label class="subm-casella">
      <input
        name="${name}"
        inputmode="decimal"
        autocomplete="off"
        value="${value}"
        placeholder="${name === "consum" ? "0" : "0,00"}"
        aria-label="${label} de la factura ${onDay(bill.day, "del")} del ${bill.day.slice(0, 4)}"
        aria-describedby="resultat-${String(bill.id)}"
        hx-post="${url}/consum"
        hx-trigger="change"
        hx-target="#resultat-${String(bill.id)}"
        hx-swap="innerHTML"
        hx-include="closest tr"
        hx-vals="${JSON.stringify({ vista: view })}"
        hx-sync="closest tr:queue all"
      />
      <span aria-hidden="true">${sign}</span>
    </label>`;
  const reading = bill.quantity === null ? null : `${quantity(bill.quantity)} ${unit ?? ""}`;

  return html`<tr>
    <td>
      ${
        canEdit
          ? html`<a class="num" href="${url}" aria-label="Factura ${onDay(bill.day, "del")} del ${bill.day.slice(0, 4)}">${day}</a>`
          : html`<span class="num">${day}</span>`
      }
      ${
        bill.isOneOff
          ? StatusPill({ tone: "neutral", label: "puntual" })
          : hasSpiked(bill, expectedOf(bills, bill, every), alertPct)
            ? StatusPill({ tone: "warn", label: "disparada" })
            : ""
      }
    </td>
    <td class="r"><span class="amt num">${signed(money(bill.amount).negated())}</span></td>
    ${
      view === "detall"
        ? html`<td class="r t-2 num subm-gran">
            ${before ? percentChange(money(bill.amount).dividedBy(before.amount).minus(1).toNumber()) : "–"}
          </td>`
        : ""
    }
    ${
      unit === null
        ? ""
        : html`<td class="r subm-mobil num ${reading === null ? "t-muted" : ""}">
              ${
                canEdit
                  ? html`<a href="${url}" tabindex="-1">${reading ?? "Sense consum"}${Icon("chev-right", "sm")}</a>`
                  : (reading ?? "–")
              }
            </td>
            <td class="r subm-gran">
              ${canEdit ? box("consum", typed?.consum ?? inBox(bill.quantity), "Consum", unit) : (reading ?? "–")}
            </td>
            <td class="r subm-gran num">
              ${
                canEdit
                  ? box("energia", typed?.energia ?? inBox(bill.energy, 2), "Energia", "€")
                  : bill.energy === null
                    ? "–"
                    : balance(bill.energy)
              }
            </td>
            <td class="r subm-gran subm-resultat" id="resultat-${String(bill.id)}">
              ${BillResult(props, bill, typed)}
            </td>`
    }
  </tr>` as Html;
}

export function BillTable(props: UtilityProps & { view: BillView }, bills: Bill[]): Html {
  const { utility, view } = props;
  const { unit } = utility;
  const years =
    view === "consums" ? [...new Set(bills.map((bill) => bill.day.slice(0, 4)))] : [];
  const columns = (view === "detall" ? 3 : 2) + (unit === null ? 0 : 4);
  const rows = (list: Bill[]) => list.map((bill) => BillRow(props, bill));

  return html`<div class="tbl-wrap">
    <table class="tbl subm-factures" data-consums>
      <thead>
        <tr>
          <th scope="col">Factura</th>
          <th scope="col" class="r">Import</th>
          ${view === "detall" ? html`<th scope="col" class="r subm-gran">Que fa un any</th>` : ""}
          ${
            unit === null
              ? ""
              : html`<th scope="col" class="r subm-mobil">Consum</th>
                  <th scope="col" class="r subm-gran">Consum</th>
                  <th scope="col" class="r subm-gran">Energia</th>
                  <th scope="col" class="r subm-gran">€/${unit}</th>`
          }
        </tr>
      </thead>
      ${
        years.length === 0
          ? html`<tbody>${rows(bills)}</tbody>`
          : years.map(
              (year) => html`<tbody>
                <tr class="subm-any"><th scope="colgroup" colspan="${String(columns)}">${year}</th></tr>
                ${rows(bills.filter((bill) => bill.day.startsWith(year)))}
              </tbody>`,
            )
      }
    </table>
  </div>` as Html;
}

export function Progress({ utility, today }: UtilityProps, oob = false): Html {
  const bills = shownBills(utility, today);
  const done = bills.filter((bill) => bill.quantity !== null).length;
  const lead =
    done === bills.length
      ? `Tens el consum de totes les factures.`
      : done === 0
        ? `Encara no tens cap consum de les ${bills.length} factures.`
        : `Tens el consum de ${done} de les ${bills.length} factures.`;
  return html`<div class="previsio-resposta subm-progres" ${oobAttributes("progres-consums", oob)}>
    <p>${lead}</p>
    <div
      class="bar"
      role="progressbar"
      aria-label="Factures amb consum"
      aria-valuemin="0"
      aria-valuemax="${String(bills.length)}"
      aria-valuenow="${String(done)}"
    >
      <span style="width:${bills.length === 0 ? "0" : String(Math.round((done / bills.length) * 100))}%"></span>
    </div>
    <p class="page-sub">
      Amb el consum de la mateixa factura de l'any passat ja et podem dir si puja perquè
      consumeixes més o perquè és més car.
    </p>
  </div>` as Html;
}

// --- What is followed ------------------------------------------------------

export interface ChooserProps {
  code: string;
  utilities: UtilityView[];
  categories: { value: number; text: string }[];
  values?: { categoria: string; unitat: string };
  errors?: FieldErrors;
}

export function Chooser(props: ChooserProps): Html {
  const { code, utilities, categories, values, errors } = props;
  const base = baseOf(code);
  return html`<div id="tria-subministraments" class="subm-tria">
    <section class="card">
      <div class="card-head"><h2 class="t-h2">Els que segueixes</h2></div>
      <div class="card-pad">
        ${
          utilities.length === 0
            ? html`<p class="t-body t-muted">Encara no en segueixes cap.</p>`
            : utilities.map(
                (utility) => html`<div class="li">
                  ${Icon(utilityIcon(utility.slug))}
                  <div class="m-body">
                    <a class="m-name" href="${base}/${String(utility.categoryId)}">${utility.name}</a>
                    <span class="m-meta">
                      ${utility.bills.length === 1 ? "1 factura" : `${utility.bills.length} factures`}
                      · ${utility.unit === null ? "només euros" : `consum en ${utility.unit}`}
                    </span>
                  </div>
                  ${Button({
                    label: "Deixa de seguir",
                    size: "sm",
                    variant: "ghost",
                    ariaLabel: `Deixa de seguir ${utility.name}`,
                    attributes: html` hx-post="${base}/${String(utility.categoryId)}/deixa"
                    hx-target="#tria-subministraments"
                    hx-swap="outerHTML"
                    hx-disabled-elt="this"` as Html,
                  })}
                </div>`,
              )
        }
      </div>
    </section>
    <section class="card">
      <div class="card-head"><h2 class="t-h2">Segueix-ne un altre</h2></div>
      <form
        class="card-pad subm-forma"
        hx-post="${base}/tria"
        hx-target="#tria-subministraments"
        hx-swap="outerHTML"
        hx-disabled-elt="find button"
      >
        ${FormError(errors)}
        ${Select({
          name: "categoria",
          tag: "Categoria",
          value: values?.categoria,
          empty: "Tria una categoria",
          options: categories,
          errors,
          help: "Va bé per a rebuts que arriben cada mes o cada dos i que canvien segons el que fas servir.",
        })}
        ${Select({
          name: "unitat",
          tag: "Consum",
          value: values?.unitat,
          options: [
            { value: "", text: "No en porta" },
            { value: "kWh", text: "kWh" },
            { value: "m³", text: "m³" },
          ],
          errors,
        })}
        ${Button({ label: "Segueix-lo", variant: "primary", type: "submit" })}
      </form>
    </section>
    <p class="t-caption">
      Si en deixes de seguir un, els consums que hi havies apuntat es guarden. Els rebuts que no
      canvien, com internet, ja són a
      <a href="/e/${code}/previsio/recurrents">Recurrents</a>.
    </p>
  </div>` as Html;
}
