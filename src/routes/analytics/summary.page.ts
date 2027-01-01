/**
 * Resum, where an espai opens. There are two, one for each kind.
 *
 * A personal espai asks how much is left and where it goes; one for expenses,
 * whether what comes in is enough. Only what is in the espai: what spans all of
 * them is in Inici.
 */

import { html } from "hono/html";

import { Amount, Icon, initialOf, Kpi, Notice, PageHead } from "../../components/ui.ts";
import {
  Flow,
  foldNodes,
  incomeGreen,
  type FlowNode,
  type FlowProps,
} from "../../components/flow.ts";
import { copy } from "../../copy.ts";
import { categoryColor } from "../../lib/category-color.ts";
import {
  balance,
  estimate,
  ofMonth,
  quantity,
  recentDay,
  rounded,
  shortDate,
  syncedAt,
} from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money } from "../../lib/money.ts";
import type { Coverage, Inflow } from "../../services/coverage.ts";
import type { Forecast } from "../../services/forecast.ts";
import type { MonthToDate, UsualByNow, VariableByNow } from "../../services/reports.ts";
import type { OpenMonth } from "../../services/savings.ts";
import type { TransactionView } from "../../services/transactions.ts";
import type { MonthBills } from "../../services/bills.ts";
import { billNote, needsLook } from "../bills/bills.fragment.ts";
import type { Subscriptions } from "../../services/subscriptions.ts";
import { nextCharge } from "../subscriptions/subscriptions.page.ts";
import { openLead } from "../savings/savings.page.ts";
import { ExpectedBalance, movementsOf } from "./analytics.page.ts";
import type { FlowChoice } from "./analytics.schema.ts";
import {
  FlowDetail,
  inWholeEuros,
  outletNodes,
  type FlowAddress,
} from "./money-flow.fragment.ts";

interface SummaryProps {
  code: string;
  today: string;
  syncedOn: Date | null;
  latest: TransactionView[];
  forecast: Forecast;
}

export interface PersonalSummaryProps extends SummaryProps {
  month: MonthToDate;
  variable: VariableByNow;
  /** Null where Estalvi is off, or has no goal yet. */
  saving: OpenMonth | null;
  subscriptions: Subscriptions;
}

export interface ExpensesSummaryProps extends SummaryProps {
  /** The espai's own name. */
  name: string;
  bills: MonthBills;
  coverage: Coverage;
  /** The way out that is open in the diagram. */
  choice: FlowChoice;
}

const more = (href: string, label: string) =>
  html`<a class="btn btn-ghost btn-sm" href="${href}">${label}${Icon("arrow-right", "sm")}</a>`;

const Head = (syncedOn: Date | null): Html =>
  PageHead({
    title: copy.resum,
    actions: syncedOn
      ? html`<span class="t-small t-muted inici-sincronitzat"
          >${Icon("refresh", "sm")}Sincronitzat ${syncedAt(syncedOn)}</span
        >`
      : undefined,
  });

const Lead = (lead: string, sub: unknown): Html =>
  html`<div class="previsio-resposta resum-resposta">
    <p>${lead}</p>
    <p class="page-sub">${sub}</p>
  </div>` as Html;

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
            const name = movement.title;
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

function NextBills({ code, forecast }: Pick<SummaryProps, "code" | "forecast">): Html {
  // Income has its own place, and its own words.
  const next = forecast.events.filter((event) => money(event.amount).isNegative()).slice(0, 4);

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

// --- Personal --------------------------------------------------------------

const TOP_CATEGORIES = 5;

const usually = (usual: string | null) => (usual === null ? "" : `Habitual: ${rounded(usual)}`);

function CategoryLine(row: UsualByNow, longest: number): Html {
  const color = categoryColor(row.color);
  const width = Math.round((money(row.amount).toNumber() / longest) * 100);
  return html`<li>
    <span class="t-small"><span class="dot" style="background:${color}"></span>${row.name}</span>
    <div class="bar" aria-hidden="true">
      <span style="width:${String(width)}%;background:${color}"></span>
    </div>
    <span class="resum-import">
      <span class="amt t-small">${balance(row.amount)}</span>
      <span class="t-caption num">${usually(row.usual)}</span>
    </span>
  </li>` as Html;
}

/** What one decides day by day, next to what it usually is by now. */
function VariableSpending({
  code,
  month,
  variable,
}: Pick<PersonalSummaryProps, "code" | "month" | "variable">): Html {
  const [first, today] = month.range;
  const lines = variable.categories.slice(0, TOP_CATEGORIES);
  const others = variable.categories.length - lines.length;
  const longest = Math.max(1, ...lines.map((line) => money(line.amount).toNumber()));

  return html`<section class="card resum-variable">
    <div class="card-head">
      <h2 class="t-h2">Despesa variable ${ofMonth(first)}</h2>
      ${more(`/e/${code}/informes?criteri=dates&des=${first}&fins=${today}`, copy.informes)}
    </div>
    <div class="card-pad inici-mes">
      <div>
        ${Kpi({
          label: "Fins avui",
          value: balance(variable.amount),
          sub:
            variable.usual === null
              ? undefined
              : html`El dia ${Number(today.slice(8, 10))} en sols portar
                  <span class="num">${rounded(variable.usual)}</span>`,
        })}
        <p class="t-caption">
          Amb <span class="num">${balance(month.fixedExpenses)}</span> de despeses fixes, has gastat
          <span class="num">${balance(month.expenses)}</span>.
          ${
            money(month.covered).isZero()
              ? ""
              : html`A part, <span class="num">${balance(month.covered)}</span> d'imprevistos
                  coberts.`
          }
        </p>
      </div>
      ${
        lines.length === 0
          ? html`<p class="t-caption">Encara no hi ha cap despesa variable aquest mes.</p>`
          : html`<ul>
              ${lines.map((line) => CategoryLine(line, longest))}
              ${others > 0 ? html`<li class="t-caption">I ${others} més</li>` : ""}
            </ul>`
      }
    </div>
  </section>` as Html;
}

function Saving({ code, saving }: { code: string; saving: OpenMonth }): Html {
  const { goalMonth, projection } = saving;
  const { goal, saved, month } = goalMonth;
  const share = money(goal).isZero() ? 0 : money(saved).dividedBy(money(goal)).toNumber() * 100;
  const width = String(Math.round(Math.min(100, Math.max(0, share))));
  return html`<section class="card">
    <div class="card-head">
      <h2 class="t-h2">${copy.estalvi} ${ofMonth(`${month}-01`)}</h2>
      ${more(`/e/${code}/estalvi`, "Obre")}
    </div>
    <div class="card-pad resum-estalvi">
      ${Kpi({
        label: "Estalviat fins avui",
        value: balance(saved),
        sub: html`Objectiu: <span class="num">${balance(goal)}</span>`,
      })}
      <div class="bar" aria-hidden="true">
        <span style="width:${width}%;background:var(--pos)"></span>
      </div>
      ${
        projection
          ? html`<p class="t-small t-2">
              Previst a final de mes: ${Amount(projection.expected, "estimate")}
            </p>`
          : ""
      }
    </div>
  </section>` as Html;
}

/** What the subscriptions cost, and the next ones to come. */
function SubscriptionsCard({ code, found }: { code: string; found: Subscriptions }): Html {
  const next = found.list
    .filter((subscription) => subscription.next !== null)
    .toSorted((a, b) => (a.next ?? "").localeCompare(b.next ?? ""));
  return html`<section class="card">
    <div class="card-head">
      <h2 class="t-h2">${copy.subscripcions}</h2>
      ${more(`/e/${code}/subscripcions`, "Totes")}
    </div>
    <div class="card-pad">
      ${Kpi({
        label: "Cada mes",
        value: balance(found.monthlyCost),
        sub: html`<span class="num">${balance(found.yearlyCost)}</span> l'any`,
      })}
    </div>
    <ul class="inici-llista">
      ${next.slice(0, 3).map(
        (subscription) => html`<li class="li">
          <div class="m-body">
            <span class="m-name">${subscription.name}</span>
            <span class="m-meta${subscription.daysLate > 0 ? " resum-tard" : ""}"
              >${nextCharge(subscription)}</span
            >
          </div>
          <span class="amt num">${balance(subscription.price)}</span>
        </li>`,
      )}
    </ul>
  </section>` as Html;
}

export function PersonalSummary(props: PersonalSummaryProps): Html {
  const { code, today, syncedOn, latest, forecast, saving, subscriptions } = props;
  return html`
    ${Head(syncedOn)} ${saving ? openLead(saving) : ""}
    <div class="inici-cos">
      <div>
        ${ExpectedBalance({ code, forecast })} ${VariableSpending(props)}
        ${LatestMovements(code, latest, today)}
      </div>
      <div>
        ${saving ? Saving({ code, saving }) : ""}
        ${subscriptions.list.length > 0 ? SubscriptionsCard({ code, found: subscriptions }) : ""}
        ${NextBills({ code, forecast })}
      </div>
    </div>
  ` as Html;
}

// --- De despeses -----------------------------------------------------------

/** The answer, and what it depends on. */
function coverageLead({ code, coverage }: ExpensesSummaryProps): Html {
  const { months, income, cost, gap, yearlyBills, inflows } = coverage;
  const recurrents = html`<a href="/e/${code}/previsio/recurrents">${copy.recurrents}</a>`;
  if (months === 0) {
    return Lead(
      "Encara és aviat per saber si n'hi ha prou.",
      "Cal un mes sencer de moviments per calcular què costa aquest espai.",
    );
  }
  if (inflows.length === 0) {
    return Lead(
      `Aquest espai costa uns ${rounded(cost)} al mes.`,
      html`Per saber si n'hi ha prou, confirma a ${recurrents} els ingressos i les aportacions
      que hi entren.`,
    );
  }

  const missing = money(gap).isNegative() && inWholeEuros(gap);
  const distance = rounded(money(gap).abs());
  const caveat =
    months < 12
      ? ` Només hi ha ${months === 1 ? "1 mes sencer" : `${months} mesos sencers`} d'historial: hi poden faltar rebuts anuals.`
      : "";
  if (!missing) {
    return Lead(
      inWholeEuros(gap)
        ? `El que hi entra cobreix les despeses de tot l'any, i en sobren uns ${distance} al mes.`
        : "El que hi entra cobreix just les despeses de tot l'any.",
      `Entren ${rounded(income)} al mes i el cost real és de ${rounded(cost)}.${caveat}`,
    );
  }
  const onlyYearly = money(gap).plus(money(yearlyBills)).gte(0);
  return Lead(
    `Falten uns ${distance} al mes per cobrir les despeses de tot l'any.`,
    (onlyYearly
      ? "Les de cada mes estan cobertes. El que no hi cap són els rebuts anuals."
      : `Entren ${rounded(income)} al mes i el cost real és de ${rounded(cost)}.`) + caveat,
  );
}

const nameOf = (inflow: Inflow) => (inflow.isContribution ? "Un altre espai" : inflow.label);

const MOST_INFLOWS = 5;

/** What comes in, what it costs, and what is missing or left over. */
export function coverageFlow(
  coverage: Pick<Coverage, "inflows" | "outlets" | "gap" | "cost">,
  choice: FlowChoice,
  address: FlowAddress,
): Pick<FlowProps, "from" | "to"> {
  const { inflows, outlets, gap, cost } = coverage;
  const from: FlowNode[] = foldNodes(
    inflows.map((inflow, index) => ({
      name: nameOf(inflow),
      amount: money(inflow.monthly).toNumber(),
      color: incomeGreen(index),
    })),
    MOST_INFLOWS,
    { name: "Altres ingressos", color: incomeGreen(MOST_INFLOWS) },
  );
  const to = outletNodes({ outlets, choice, address }).filter((node) => node.amount > 0);

  if (inflows.length === 0) {
    const amount = money(cost).toNumber();
    from.push({ name: "Sense confirmar", amount, color: "var(--ink-4)", isRemainder: true });
  } else if (inWholeEuros(gap)) {
    const amount = money(gap).abs().toNumber();
    if (money(gap).isNegative()) {
      from.push({
        name: "Falten",
        amount,
        color: "var(--neg)",
        isRemainder: true,
        note: "del saldo",
      });
    } else {
      to.push({ name: "Queda al compte", amount, color: "var(--pos)", isRemainder: true });
    }
  }
  return { from, to };
}

export interface CoverageCardProps {
  code: string;
  name: string;
  coverage: Coverage;
  choice: FlowChoice;
}

export function CoverageCard({ code, name, coverage, choice }: CoverageCardProps): Html {
  const { inflows, months, gap, recommended, yearlyBills } = coverage;
  const missing = money(gap).isNegative() && inWholeEuros(gap);
  const address: FlowAddress = ({ outlet }) => {
    const query = outlet === null ? "" : `?sortida=${encodeURIComponent(outlet)}`;
    return { page: `/e/${code}${query}`, fragment: `/e/${code}/fragment/diners${query}` };
  };
  const flowing = missing || inflows.length === 0 ? coverage.cost : coverage.income;

  return html`<section
    class="card flux-targeta"
    id="diagrama-diners"
    hx-target="#diagrama-diners"
    hx-swap="outerHTML"
  >
    <div class="card-head"><h2 class="t-h2">D'on venen i on van els diners</h2></div>
    <div class="card-pad cobertura">
      <p class="t-caption">
        ${months === 1 ? "L'últim mes sencer." : `Un mes mitjà dels últims ${months}.`}
        ${
          inWholeEuros(yearlyBills)
            ? html`Els rebuts anuals hi compten repartits:
                <span class="num">${balance(yearlyBills)}</span> al mes.`
            : ""
        }
      </p>
      ${Flow({ ...coverageFlow(coverage, choice, address), through: name, amount: flowing })}
      ${
        missing && inflows.length > 0
          ? Notice({
              icon: "bulb",
              children: html`<span
                >Amb <b class="num">${rounded(recommended)} al mes</b> es cobreixen les despeses
                de tot l'any. Són ${rounded(money(gap).abs())} més que ara.</span
              >`,
            })
          : ""
      }
    </div>
    ${FlowDetail({
      outlets: coverage.outlets,
      choice,
      address,
      unit:
        months === 1 ? "l'últim mes" : `en ${String(months)} mesos. Els imports són per mes`,
      movements: ({ categoryId }) => movementsOf(code, categoryId, "despeses", coverage.range),
    })}
  </section>` as Html;
}

const INFLOW_STATE = {
  arrived: "Ha arribat",
  due: "S'espera",
  late: "No ha arribat. S'esperava",
} as const;

/** The month's bills, and the ones that ask for a look. */
function BillsCard({ code, bills }: { code: string; bills: MonthBills }): Html {
  const looks = bills.bills.filter(needsLook);
  const total = bills.bills.length;
  const width = total === 0 ? 0 : Math.round((bills.arrived / total) * 100);
  return html`<section class="card">
    <div class="card-head">
      <h2 class="t-h2">${copy.rebuts} ${ofMonth(`${bills.month}-01`)}</h2>
      ${more(`/e/${code}/rebuts`, "Tots")}
    </div>
    ${
      total === 0
        ? html`<p class="card-pad t-caption">Aquest mes no s'espera cap rebut.</p>`
        : html`<div class="card-pad resum-estalvi">
              ${Kpi({
                label: "Han arribat",
                value: `${bills.arrived} de ${total}`,
                sub: html`<span class="num">${balance(bills.charged)}</span> cobrats`,
              })}
              <div class="bar" aria-hidden="true">
                <span style="width:${String(width)}%;background:var(--primary-mark)"></span>
              </div>
            </div>
            <ul class="inici-llista">
              ${looks.slice(0, 4).map(
                (bill) => html`<li class="li">
                  <div class="m-body">
                    <span class="m-name">${bill.name}</span>
                    <span class="m-meta${bill.state === "missing" ? " resum-tard" : ""}"
                      >${bill.state === "missing" ? "No ha arribat · " : ""}${billNote(bill)}</span
                    >
                  </div>
                  <span class="amt num"
                    >${bill.amount === null ? estimate(bill.expected ?? "0") : balance(bill.amount)}</span
                  >
                </li>`,
              )}
            </ul>`
    }
  </section>` as Html;
}

function Inflows({ inflows, today }: { inflows: Inflow[]; today: string }): Html {
  const shown = inflows.flatMap((inflow) =>
    inflow.thisMonth ? [{ ...inflow.thisMonth, name: nameOf(inflow) }] : [],
  );
  return html`<section class="card">
    <div class="card-head">
      <h2 class="t-h2">Ingressos ${ofMonth(today)}</h2>
    </div>
    ${
      shown.length === 0
        ? html`<p class="card-pad t-caption">No se n'espera cap aquest mes.</p>`
        : html`<ul class="inici-llista">
            ${shown.map(
              ({ name, state, day, amount }) => html`<li class="li">
                <div class="m-body">
                  <span class="m-name">${name}</span>
                  <span class="m-meta${state === "late" ? " resum-tard" : ""}"
                    >${INFLOW_STATE[state]} · ${shortDate(day)}</span
                  >
                </div>
                ${state === "arrived" ? Amount(amount) : Amount(amount, "estimate")}
              </li>`,
            )}
          </ul>`
    }
  </section>` as Html;
}

const figure = (label: string, value: string, sub: string) =>
  html`<div class="kpi">
    <span class="kpi-label">${label}</span>
    <span class="t-kpi-sm">${value}</span>
    <span class="kpi-sub">${sub}</span>
  </div>`;

function Figures({ coverage, forecast }: ExpensesSummaryProps): Html {
  const { months, inflows, income, cost, cushion } = coverage;
  return html`<section class="card previsio-xifres resum-xifres" aria-label="Xifres clau">
    ${figure(
      "Hi entra cada mes",
      inflows.length === 0 ? "—" : balance(income),
      inflows.length === 0
        ? "Cap ingrés confirmat"
        : inflows.length === 1
          ? "1 ingrés confirmat"
          : `${inflows.length} ingressos confirmats`,
    )}
    ${figure(
      "Cost real al mes",
      months === 0 ? "—" : balance(cost),
      months === 0
        ? "Encara no hi ha cap mes sencer"
        : months === 1
          ? "De l'últim mes"
          : `Mitjana dels últims ${months} mesos`,
    )}
    ${figure(
      "Coixí",
      cushion === null ? "—" : cushion === 1 ? "1 mes" : `${quantity(cushion)} mesos`,
      `${balance(forecast.openingBalance)} de saldo`,
    )}
  </section>` as Html;
}

export function ExpensesSummary(props: ExpensesSummaryProps): Html {
  const { code, today, syncedOn, latest, forecast, coverage } = props;
  return html`
    ${Head(syncedOn)} ${coverageLead(props)} ${Figures(props)}
    <div class="inici-cos">
      <div>
        ${coverage.months > 0 ? CoverageCard({ code, name: props.name, coverage, choice: props.choice }) : ""}
        ${ExpectedBalance({ code, forecast })} ${LatestMovements(code, latest, today)}
      </div>
      <div>
        ${BillsCard({ code, bills: props.bills })}
        ${Inflows({ inflows: coverage.inflows, today })} ${NextBills({ code, forecast })}
      </div>
    </div>
  ` as Html;
}
