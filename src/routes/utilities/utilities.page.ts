/**
 * Subministraments: all of them, one of them, and its bills with their
 * consumption.
 */

import { html, raw } from "hono/html";

import { Field, FormError, type FieldErrors } from "../../components/form.ts";
import { Amount, Button, EmptyState, Icon, PageHead, StatusPill } from "../../components/ui.ts";
import {
  aroundDay,
  balance,
  change,
  estimate,
  money as signed,
  ofMonth,
  onDay,
  percentChange,
  price,
  quantity,
  rounded,
  shortDate,
  theMonth,
} from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money, sum, toMoneyString, type MoneyString } from "../../lib/money.ts";
import { shownBills, type LastBill, type UtilityView } from "../../services/utilities.ts";
import { unitPrice, yearBefore, type Bill } from "../../services/utility-rules.ts";
import {
  baseOf,
  BillTable,
  capitalized,
  companyName,
  ChartsCard,
  Chooser,
  doubtText,
  inBox,
  Legend,
  Line,
  ofUtility,
  pace,
  Progress,
  ReasonsCard,
  urlOf,
  UtilityChart,
  utilityIcon,
  type ChooserProps,
  type Typed,
  type UtilityProps,
} from "./utilities.fragment.ts";
import { ALERT_PERCENTAGES } from "./utilities.schema.ts";

const Lead = (lead: unknown, sub?: unknown): Html =>
  html`<div class="previsio-resposta">
    <p>${lead}</p>
    ${sub ? html`<p class="page-sub">${sub}</p>` : ""}
  </div>` as Html;

const Back = (href: string, label: string): Html =>
  html`<a class="subm-torna t-small" href="${href}">${Icon("chev-left", "sm")}${label}</a>` as Html;

/** Less than this between two years is the same. */
const SAME = 0.03;
const isSame = (now: MoneyString, before: MoneyString) =>
  money(now).minus(before).abs().lte(money(before).times(SAME));

/** «uns 29 € més que», «24 € menys que», and nothing when it is the same. */
function difference(now: MoneyString, before: MoneyString): string {
  const gap = money(now).minus(before);
  return `${rounded(gap.abs())} ${gap.isNegative() ? "menys" : "més"}`;
}

// --- All of them -----------------------------------------------------------

export interface OverviewProps {
  code: string;
  canEdit: boolean;
  utilities: UtilityView[];
  today: string;
}

function overviewLead(utilities: UtilityView[]): Html {
  const now = toMoneyString(sum(utilities.map(({ year }) => year.now)));
  const compared = utilities.flatMap(({ name, year }) =>
    year.before === null ? [] : [{ name, now: year.now, before: year.before }],
  );
  const lead = `Els últims 12 mesos t'han costat ${balance(now)}`;
  if (compared.length < utilities.length) {
    return Lead(
      `${lead}.`,
      "Quan hi hagi dos anys de factures de tots, també et direm si puja o baixa.",
    );
  }
  const before = toMoneyString(sum(compared.map((row) => row.before)));
  const moves = compared.map(({ name, now: mine, before: old }) =>
    isSame(mine, old) ? `${name}, gairebé igual.` : `${name}, ${difference(mine, old)}.`,
  );
  return Lead(
    isSame(now, before) && money(now).minus(before).abs().lt(1)
      ? `${lead}, el mateix que els 12 d'abans.`
      : `${lead}, uns ${difference(now, before)} que els 12 d'abans.`,
    moves.join(" "),
  );
}

/** «Has consumit 93 kWh més que fa un any i el kWh és un 11 % més car.» */
function spikeReason({ unit }: UtilityView, { bill, before }: LastBill): string {
  if (!before || unit === null || bill.quantity === null || before.quantity === null) return "";
  const gap = money(bill.quantity).minus(before.quantity);
  const consumed = gap.isZero()
    ? "Has consumit el mateix que fa un any"
    : `Has consumit ${quantity(gap.abs())} ${unit} ${gap.isNegative() ? "menys" : "més"} que fa un any`;
  const [now, old] = [unitPrice(bill), unitPrice(before)];
  const moved = now && old && !old.isZero() ? now.dividedBy(old).minus(1).toNumber() : 0;
  if (Math.abs(moved) < 0.01) return `${consumed}.`;
  return `${consumed} i el ${unit} és un ${percentChange(Math.abs(moved)).replace("+", "")} més ${moved > 0 ? "car" : "barat"}.`;
}

function OneOffForm(props: {
  url: string;
  bill: Bill;
  back: "inici" | "detall";
  label: string;
  value: "si" | "no";
}): Html {
  return html`<form hx-post="${props.url}/factures/${String(props.bill.id)}/puntual" hx-swap="none" hx-disabled-elt="find button">
    <input type="hidden" name="puntual" value="${props.value}" />
    <input type="hidden" name="torna" value="${props.back}" />
    ${Button({ label: props.label, size: "sm", variant: "ghost", type: "submit" })}
  </form>` as Html;
}

function SpikeCard(props: OverviewProps, utility: UtilityView): Html | "" {
  const { last } = utility;
  if (!last?.hasSpiked || !last.expected) return "";
  const url = urlOf({ code: props.code, utility });
  return html`<section class="card subm-avis" aria-label="Factura disparada">
    <span class="sev sev-warn">${Icon("alert")}</span>
    <div>
      <h2 class="t-h3">
        La factura ${ofUtility(utility.name)} ${theMonth(last.bill.day, "del")} s'ha disparat
      </h2>
      <p class="t-body t-2">
        Són <span class="amt num">${balance(last.bill.amount)}</span> i, per l'època de l'any,
        n'esperàvem uns ${rounded(last.expected.amount)}. ${spikeReason(utility, last)}
      </p>
    </div>
    <div class="toolbar">
      ${Button({ label: "Mira per què", size: "sm", variant: "primary", href: url })}
      ${
        props.canEdit
          ? OneOffForm({
              url,
              bill: last.bill,
              back: "inici",
              label: "És puntual",
              value: "si",
            })
          : ""
      }
    </div>
  </section>` as Html;
}

function UtilityCard(props: OverviewProps, utility: UtilityView): Html {
  const { code, today } = props;
  const { name, slug, company, every, year, last, coming, categoryId } = utility;
  const next = coming[0];
  return html`<a class="card subm-targeta" href="${urlOf({ code, utility })}">
    <span class="subm-targeta-cap">
      <span class="subm-icona">${Icon(utilityIcon(slug))}</span>
      <span class="m-body">
        <span class="t-h3">${name}</span>
        <span class="t-caption">
          ${last === null ? "Encara no hi ha factures" : [companyName(company), pace(every)].filter(Boolean).join(" · ")}
        </span>
      </span>
      ${last?.hasSpiked ? StatusPill({ tone: "warn", icon: "alert", label: "S'ha disparat" }) : ""}
    </span>
    <span class="subm-targeta-xifra">
      <span class="t-kpi-sm">${balance(year.now)}</span>
      ${
        year.before === null || money(year.before).isZero()
          ? ""
          : html`<span class="t-small t-2 num">
              ${change(money(year.now).minus(year.before))} ·
              ${percentChange(money(year.now).dividedBy(year.before).minus(1).toNumber())}
            </span>`
      }
    </span>
    ${
      last === null
        ? ""
        : html`<span class="subm-targeta-grafic">
            ${UtilityChart({ id: `grafic-${categoryId}`, utility, today, what: "euros", height: 132, ahead: 1 })}
          </span>`
    }
    <span class="subm-targeta-peu">
      <span class="t-small t-2">
        ${next ? `Propera, ${aroundDay(next.day)}` : "Encara no podem preveure la propera"}
      </span>
      ${next ? Amount(next.amount, "estimate") : ""}
      ${Icon("chev-right", "sm")}
    </span>
  </a>` as Html;
}

function ComingCard({ utilities }: OverviewProps): Html | "" {
  const rows = utilities
    .flatMap((utility) => utility.coming.map((bill) => ({ utility, bill })))
    .toSorted((a, b) => a.bill.day.localeCompare(b.bill.day));
  if (rows.length === 0) return "";
  const total = toMoneyString(sum(rows.map(({ bill }) => bill.amount)));

  return html`<section class="card subm-vindra">
    <div class="card-head">
      <h2 class="t-h2">Què vindrà els propers 90 dies</h2>
      ${Amount(total, "estimate")}
    </div>
    <div class="tbl-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th scope="col">Cap al</th>
            <th scope="col">Subministrament</th>
            <th scope="col" class="r nomes-gran">Fa un any</th>
            <th scope="col" class="r">Previst</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(({ utility, bill }) => {
            const old = yearBefore(utility.bills, bill.day, utility.every)?.amount ?? null;
            return html`<tr>
              <td class="num t-2">${shortDate(bill.day)}</td>
              <td><span class="subm-nom">${Icon(utilityIcon(utility.slug), "sm")}${utility.name}</span></td>
              <td class="r num t-2 nomes-gran">${old === null ? "–" : balance(old)}</td>
              <td class="r">${Amount(bill.amount, "estimate")}</td>
            </tr>`;
          })}
        </tbody>
      </table>
    </div>
  </section>` as Html;
}

export function OverviewPage(props: OverviewProps): Html {
  const { code, canEdit, utilities } = props;
  const base = baseOf(code);
  const measured = utilities.find((utility) => utility.unit !== null && utility.last !== null);
  const choose = canEdit
    ? Button({ label: "Tria què segueixes", icon: "sliders", href: `${base}/tria` })
    : "";

  if (utilities.length === 0) {
    return html`<div class="previsio subm">
      ${PageHead({ title: "Subministraments" })}
      ${EmptyState({
        title: "Encara no hi ha prou factures",
        body: "Quan n'hi hagi tres d'electricitat, de gas o d'aigua, aquí veuràs com evolucionen i què vindrà.",
      })}
      ${choose ? html`<div class="toolbar">${choose}</div>` : ""}
    </div>` as Html;
  }

  return html`<div class="previsio subm">
    ${PageHead({
      title: "Subministraments",
      actions:
        canEdit && measured
          ? Button({
              label: "Afegeix consums",
              icon: "plus",
              href: `${urlOf({ code, utility: measured })}/consums`,
            })
          : undefined,
    })}
    ${overviewLead(utilities)} ${utilities.map((utility) => SpikeCard(props, utility))}
    <div class="subm-titol">
      <h2 class="t-h2">Últims 12 mesos</h2>
      ${Legend()}
    </div>
    <div class="subm-targetes">${utilities.map((utility) => UtilityCard(props, utility))}</div>
    <div class="previsio-cos">
      ${ComingCard(props)}
      <aside class="card card-pad previsio-calcul subm-que">
        <h2 class="t-h3">Què hi ha aquí</h2>
        <p class="t-small t-2">
          Els rebuts que canvien segons el que consumeixes. Si canvies de companyia, la història
          continua: seguim la categoria, no el nom del rebut.
        </p>
        <p class="t-small t-2">
          Els que sempre són iguals, com internet, els tens a
          <a href="/e/${code}/previsio/recurrents">Recurrents</a>.
        </p>
        ${choose}
      </aside>
    </div>
  </div>` as Html;
}

export function ChooserPage(props: ChooserProps): Html {
  return html`<div class="previsio subm">
    <div>
      ${Back(baseOf(props.code), "Subministraments")}
      ${PageHead({ title: "Tria què segueixes", inner: true })}
    </div>
    ${Chooser(props)}
  </div>` as Html;
}

// --- One of them -----------------------------------------------------------

function detailLead({ utility }: UtilityProps): Html {
  const { last, year } = utility;
  if (last === null) return Lead("Encara no hi ha cap factura.");
  const { bill, before, reasons } = last;
  const yearly =
    year.before === null
      ? ""
      : isSame(year.now, year.before)
        ? "En conjunt, els últims 12 mesos són gairebé iguals que els 12 d'abans."
        : `En conjunt, els últims 12 mesos són ${difference(year.now, year.before)} que els 12 d'abans.`;

  if (before === null) {
    return Lead(
      `L'última factura és de ${balance(bill.amount)}, ${onDay(bill.day, "del")}.`,
      "Quan hi hagi la mateixa factura de dos anys, les compararem aquí.",
    );
  }
  const month = theMonth(bill.day);
  if (isSame(bill.amount, before.amount)) {
    return Lead(
      `La factura ${theMonth(bill.day, "del")} és gairebé igual que la de fa un any.`,
      yearly,
    );
  }

  const gap = money(bill.amount).minus(before.amount);
  const up = !gap.isNegative();
  let cause = "";
  if (reasons) {
    // Only what pushes the same way as the bill can explain it.
    const [consumption, cost, rest] = [reasons.consumption, reasons.price, reasons.rest].map(
      (part) => money(part).times(up ? 1 : -1),
    );
    if (consumption && cost && rest) {
      if (consumption.gt(cost) && consumption.gt(rest)) {
        cause = `, sobretot perquè has consumit ${up ? "més" : "menys"}`;
      } else if (cost.gt(consumption) && cost.gt(rest)) {
        cause = `, sobretot perquè el ${utility.unit} és més ${up ? "car" : "barat"}`;
      }
    }
  }
  return Lead(
    `${capitalized(month)} has pagat ${balance(gap.abs())} ${up ? "més" : "menys"} que fa un any${cause}.`,
    yearly,
  );
}

/** The price of the last bill, and since when it is that one. */
function priceFigure({ bills, unit }: UtilityView): { value: string; sub: string } | null {
  if (unit === null) return null;
  const priced = bills.flatMap((bill) => {
    const cost = unitPrice(bill);
    return cost === null ? [] : [{ bill, cost }];
  });
  const last = priced.at(-1);
  if (!last) return null;
  const isCurrent = (cost: typeof last.cost) =>
    cost.minus(last.cost).abs().lte(last.cost.times(0.01));
  const changed = priced.findLastIndex(({ cost }) => !isCurrent(cost));
  const old = priced[changed];
  const since = priced[changed + 1];
  return {
    value: price(last.cost),
    sub:
      !old || !since
        ? "Sense canvis"
        : since === last
          ? `La factura d'abans, ${price(old.cost)}`
          : `Des ${theMonth(since.bill.day, "del")}; abans, ${price(old.cost)}`,
  };
}

function Figure(label: string, value: unknown, sub: string): Html {
  return html`<div class="kpi">
    <span class="kpi-label">${label}</span>
    <span class="t-kpi-sm">${value}</span>
    <span class="kpi-sub">${sub}</span>
  </div>` as Html;
}

function Figures(props: UtilityProps, last: LastBill): Html {
  const { utility } = props;
  const { year, unit } = utility;
  const next = utility.coming[0];
  const cost = priceFigure(utility);
  return html`<section class="card previsio-xifres" aria-label="Xifres clau">
    ${Figure(
      "Última factura",
      balance(last.bill.amount),
      last.expected
        ? `${shortDate(last.bill.day)} · n'esperàvem ${estimate(last.expected.amount)}`
        : shortDate(last.bill.day),
    )}
    ${Figure(
      "Últims 12 mesos",
      balance(year.now),
      year.before === null || money(year.before).isZero()
        ? "Encara sense any anterior"
        : `${change(money(year.now).minus(year.before))} · ${percentChange(money(year.now).dividedBy(year.before).minus(1).toNumber())}`,
    )}
    ${
      unit === null
        ? ""
        : Figure(
            `Preu del ${unit}`,
            cost?.value ?? "–",
            cost?.sub ?? "Cal el consum i l'energia",
          )
    }
    ${Figure(
      "Propera factura",
      next ? estimate(next.amount) : "–",
      next
        ? `${aroundDay(next.day)} · entre ${rounded(next.low).replace(/\s€$/, "")} i ${rounded(next.high)}`
        : "Encara no la podem preveure",
    )}
  </section>` as Html;
}

function Calculation({ utility }: UtilityProps): Html | "" {
  const next = utility.coming[0];
  if (!next) return "";
  const miss = percentChange(utility.margin).replace("+", "");
  const how = {
    adjusted:
      "Agafem la mateixa factura de l'any passat, que ja porta el fred i la calor, i l'ajustem amb el que ha canviat l'últim mig any.",
    lastYear:
      "Agafem la mateixa factura de l'any passat. Quan hi hagi un any i mig de factures, també l'ajustarem amb com va l'any.",
    average:
      "Encara no hi ha la mateixa factura de l'any passat. De moment és la mitjana de les últimes, i no sap si fa fred o calor.",
  }[next.basis];

  return html`<section class="card card-pad previsio-calcul">
    <h2 class="t-h3">Com preveiem la propera</h2>
    ${
      next.baseDay === null
        ? Line("Mitjana de les últimes", balance(next.base))
        : Line(
            `La ${ofMonth(next.baseDay)} del ${next.baseDay.slice(0, 4)}`,
            balance(next.base),
          )
    }
    ${next.trend === null ? "" : Line("Com va aquest mig any", percentChange(next.trend))}
    <hr class="divider" />
    ${Line(`La ${ofMonth(next.day)} del ${next.day.slice(0, 4)}`, estimate(next.amount), true)}
    <p class="t-caption">
      ${how} Amb les últimes factures ens hem equivocat un ${miss} de mitjana, i d'aquí surt el
      marge.
    </p>
  </section>` as Html;
}

export function UtilityPage(props: UtilityProps): Html {
  const { code, canEdit, utility, today } = props;
  const { name, slug, company, every, last, unit, alertPct } = utility;
  const url = urlOf(props);
  const bills = shownBills(utility, today);
  const latest = bills.slice(0, 6);
  const hasMore = bills.length > latest.length;

  return html`<div class="previsio subm">
    <div>
      ${Back(baseOf(code), "Subministraments")}
      <div class="page-head">
        <div class="subm-cap">
          <span class="subm-icona is-gran">${Icon(utilityIcon(slug), "lg")}</span>
          <div>
            <h1 class="page-title">${name}</h1>
            ${
              last
                ? html`<p class="page-sub">
                    ${[companyName(company), pace(every)].filter(Boolean).join(" · ")}
                  </p>`
                : ""
            }
          </div>
        </div>
        ${
          canEdit
            ? html`<label class="subm-llindar t-small">
                Marca les que passin d'un
                <select
                  class="select"
                  name="avis"
                  hx-post="${url}/avis"
                  hx-trigger="change"
                  hx-swap="none"
                >
                  ${[...new Set([...ALERT_PERCENTAGES, alertPct])]
                    .toSorted((a, b) => a - b)
                    .map(
                      (option) =>
                        html`<option value="${String(option)}" ${option === alertPct ? raw("selected") : ""}>${String(option)} %</option>`,
                    )}
                </select>
                del previst
              </label>`
            : ""
        }
      </div>
    </div>
    ${detailLead(props)}
    ${
      last?.bill.isOneOff
        ? html`<div class="notice" role="note">
            ${Icon("info", "sm")}
            <span>
              La factura ${theMonth(last.bill.day, "del")} és puntual: no compta per preveure les
              properes.
            </span>
            ${canEdit ? OneOffForm({ url, bill: last.bill, back: "detall", label: "Torna-la a comptar", value: "no" }) : ""}
          </div>`
        : ""
    }
    ${last ? Figures(props, last) : ""}
    ${
      last
        ? html`<div class="previsio-cos">
            <div class="subm-principal">
              ${ChartsCard(props)}
              <section class="card">
                <div class="card-head">
                  <h2 class="t-h2">${unit === null ? "Factures" : "Factures i consums"}</h2>
                  ${
                    unit !== null && canEdit
                      ? Button({ label: "Posa'ls al dia", size: "sm", href: `${url}/consums` })
                      : ""
                  }
                </div>
                ${BillTable({ ...props, view: "detall" }, latest)}
                ${
                  hasMore
                    ? html`<div class="card-foot">
                        <span class="t-caption nomes-gran">
                          ${unit !== null && canEdit ? "El que escrius es desa sol." : ""}
                        </span>
                        ${Button({
                          label: `Mostra les ${bills.length}`,
                          size: "sm",
                          variant: "ghost",
                          href: `${url}/consums`,
                        })}
                      </div>`
                    : ""
                }
              </section>
            </div>
            <aside class="previsio-costat">${ReasonsCard(props)} ${Calculation(props)}</aside>
          </div>`
        : ""
    }
  </div>` as Html;
}

// --- Its bills -------------------------------------------------------------

const PaperRow = (label: string, value: string, marked = false) =>
  html`<div class="${marked ? "is-marcat" : ""}"><span>${label}</span><span class="num">${value}</span></div>`;

/** Where the two figures are on a bill. An example, not anybody's. */
function WhereToLook({ unit }: UtilityView): Html {
  return html`<aside class="card card-pad previsio-calcul subm-exemple">
    <h2 class="t-h3">On ho trobo</h2>
    <div class="subm-paper" aria-hidden="true">
      ${PaperRow("Consum total", `331 ${unit ?? ""}`, true)}
      ${PaperRow("Part fixa", "14,10 €")}
      ${PaperRow("Energia consumida", "52,30 €", true)}
      ${PaperRow("Impostos i comptador", "19,03 €")}
      ${PaperRow("Total", "85,43 €")}
    </div>
    <p class="t-caption">
      Només cal el consum. Si hi poses també el que costa, separem el que consumeixes del que
      s'ha encarit. El total ja el sabem pel banc.
    </p>
  </aside>` as Html;
}

const Tab = (label: string, href: string, active: boolean, count?: number) =>
  html`<a class="${active ? "is-active" : ""}" href="${href}" ${active ? raw('aria-current="page"') : ""}>
    ${label}${count === undefined ? "" : html` <span class="count">${String(count)}</span>`}
  </a>`;

export function BillsPage(props: UtilityProps & { onlyMissing: boolean }): Html {
  const { canEdit, utility, today, onlyMissing } = props;
  const { name, unit } = utility;
  const url = urlOf(props);
  const bills = shownBills(utility, today);
  const missing = bills.filter((bill) => bill.quantity === null);
  const shown = onlyMissing ? missing : bills;
  return html`<div class="previsio subm">
    <div>
      ${Back(url, name)}
      ${PageHead({
        title: unit === null ? `Factures ${ofUtility(name)}` : `Consums ${ofUtility(name)}`,
        inner: true,
        actions:
          unit === null
            ? undefined
            : html`<div class="seg">
                ${Tab("Totes", `${url}/consums`, !onlyMissing)}
                ${Tab("Sense consum", `${url}/consums?mostra=sense`, onlyMissing, missing.length)}
              </div>`,
      })}
    </div>
    ${unit === null ? "" : Progress(props)}
    <div class="previsio-cos">
      <section class="card subm-principal">
        ${
          shown.length === 0
            ? EmptyState({ title: "Totes les factures tenen consum" })
            : BillTable({ ...props, view: "consums" }, shown)
        }
        ${
          unit !== null && canEdit
            ? html`<div class="card-foot subm-gran">
                <span class="t-caption">
                  Es desa sol quan surts de la casella. Tab va a la següent; Retorn, a la factura
                  de sota.
                </span>
              </div>`
            : ""
        }
      </section>
      ${unit === null || !canEdit ? "" : WhereToLook(utility)}
    </div>
  </div>` as Html;
}

export interface BillFormProps extends UtilityProps {
  bill: Bill;
  typed?: Typed;
}

/** One bill. It is where a phone writes, and where any bill can be set aside. */
export function BillPage(props: BillFormProps): Html {
  const { utility, bill, typed, today } = props;
  const { unit, slug, company, bills, every } = utility;
  const url = urlOf(props);
  const before = yearBefore(bills, bill.day, every);
  const next = shownBills(utility, today).find((other) => other.day < bill.day);
  const cost = unitPrice(bill);
  const oldCost = before && unitPrice(before);
  const errors: FieldErrors = { ...typed?.errors };
  if (typed?.doubt) {
    const { instead } = typed.doubt;
    errors.consum = [
      `${doubtText(typed.doubt, bill, unit, typed.consum ?? "")} ${
        instead === null ? "És correcte?" : `Hi sobra un zero? Potser són ${instead}.`
      }`,
    ];
  }

  return html`<div id="factura" class="previsio subm subm-una">
    <div>
      ${Back(`${url}/consums`, unit === null ? "Factures" : "Consums")}
      ${PageHead({ title: unit === null ? "Factura" : "Afegeix el consum", inner: true })}
    </div>
    <section class="card card-pad subm-factura">
      <span class="subm-icona">${Icon(utilityIcon(slug))}</span>
      <div class="m-body">
        <span class="m-name">
          Factura ${onDay(bill.day, "del")}${bill.day.slice(0, 4) === today.slice(0, 4) ? "" : ` del ${bill.day.slice(0, 4)}`}
        </span>
        ${company ? html`<span class="m-meta">${utility.name}</span>` : ""}
      </div>
      <span class="amt num">${signed(money(bill.amount).negated())}</span>
    </section>
    ${
      unit === null
        ? ""
        : html`<form
            class="subm-forma"
            hx-post="${url}/factures/${String(bill.id)}"
            hx-target="#factura"
            hx-swap="outerHTML"
            hx-disabled-elt="find button"
          >
            ${FormError(errors)}
            ${Field({
              name: "consum",
              tag: `Consum total, en ${unit}`,
              value: typed?.consum ?? inBox(bill.quantity),
              autocomplete: "off",
              autofocus: true,
              errors,
              help:
                before?.quantity == null
                  ? undefined
                  : `Fa un any, ${quantity(before.quantity)} ${unit}.`,
            })}
            ${Field({
              name: "energia",
              tag: "Què costa l'energia, en euros (opcional)",
              value: typed?.energia ?? inBox(bill.energy, 2),
              autocomplete: "off",
              errors,
              help: "És la línia de l'energia, sense la part fixa ni els impostos.",
            })}
            ${
              cost === null
                ? ""
                : html`<div class="notice" role="note">
                    ${Icon("info", "sm")}
                    <span>
                      Surt a ${price(cost)} el ${unit}.
                      ${oldCost ? `Fa un any el pagaves a ${price(oldCost)}.` : ""}
                    </span>
                  </div>`
            }
            ${typed?.doubt ? html`<input type="hidden" name="confirmat" value="1" />` : ""}
            ${Button({
              label: typed?.doubt ? "És correcte, desa'l" : "Desa el consum",
              variant: "primary",
              size: "lg",
              type: "submit",
            })}
            ${
              next && !typed?.doubt
                ? html`<button type="submit" class="btn btn-ghost btn-lg" name="despres" value="seguent">
                    Desa i passa a la ${onDay(next.day, "del")}
                  </button>`
                : ""
            }
          </form>`
    }
    <section class="card card-pad subm-puntual">
      <p class="t-small t-2">
        ${
          bill.isOneOff
            ? "Aquesta factura és puntual: surt a la història i no compta per preveure les properes."
            : "Si aquesta factura no representa el que pagues normalment, marca-la com a puntual i no comptarà per preveure les properes."
        }
      </p>
      ${OneOffForm({
        url,
        bill,
        back: "detall",
        label: bill.isOneOff ? "Torna-la a comptar" : "És puntual",
        value: bill.isOneOff ? "no" : "si",
      })}
    </section>
  </div>` as Html;
}
