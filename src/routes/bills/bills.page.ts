/**
 * Rebuts: the bills of a month, and the twelve that come after this one.
 */

import { html } from "hono/html";

import { Icon, PageHead, type IconName } from "../../components/ui.ts";
import { copy } from "../../copy.ts";
import { estimate, monthName, rounded } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money, toMoneyString } from "../../lib/money.ts";
import { formatMonth } from "../../lib/time.ts";
import type { BillsCalendar } from "../../services/bills.ts";
import { BillsList, type BillsListProps } from "./bills.fragment.ts";

export interface BillsPageProps extends BillsListProps {
  calendar: BillsCalendar;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const monthTotal = (row: BillsCalendar["months"][number]) =>
  money(row.frequent).plus(money(row.yearly));

function MonthSteps({ code, view }: BillsListProps): Html {
  const step = (month: string | null, icon: IconName, label: string) =>
    month === null
      ? ""
      : html`<a
          class="btn btn-ghost btn-icon"
          href="/e/${code}/rebuts?mes=${month}"
          aria-label="${label}"
          >${Icon(icon)}</a
        >`;
  return html`<div class="estalvi-mes">
    ${step(view.previous, "chev-left", "Mes anterior")}
    <span class="t-h3">${capitalized(formatMonth(view.month))}</span>
    ${step(view.next, "chev-right", "Mes següent")}
  </div>` as Html;
}

/** Bars of plain HTML: twelve figures need no script, and a reader hears them. */
function Year({ months }: BillsCalendar): Html {
  const highest = Math.max(1, ...months.map((row) => monthTotal(row).toNumber()));
  const height = (amount: string) => ((money(amount).toNumber() / highest) * 100).toFixed(1);

  return html`<section class="card">
    <div class="card-head"><h2 class="t-h2">Els dotze mesos següents</h2></div>
    <div class="card-pad">
      <ol class="rebuts-any">
        ${months.map((row) => {
          const isYearly = !money(row.yearly).isZero();
          const name = monthName(`${row.month}-01`);
          return html`<li class="${isYearly ? "te-anual" : ""}">
            <span class="rebuts-total num">${rounded(toMoneyString(monthTotal(row)))}</span>
            <span class="rebuts-columna" aria-hidden="true">
              <span class="es-anual" style="height:${height(row.yearly)}%"></span>
              <span style="height:${height(row.frequent)}%"></span>
            </span>
            <span class="t-caption">
              <span class="nomes-lectors"
                >${name}${isYearly ? `, amb ${rounded(row.yearly)} de rebuts anuals` : ""}</span
              >
              <span aria-hidden="true">${name.slice(0, 3)}</span>
            </span>
          </li>`;
        })}
      </ol>
      <div class="rebuts-llegenda t-caption">
        <span><span class="dot"></span>Rebuts habituals</span>
        <span><span class="dot es-anual"></span>Un o dos cops l'any</span>
      </div>
    </div>
  </section>` as Html;
}

function Yearly({ code, yearly }: { code: string } & Pick<BillsCalendar, "yearly">): Html {
  const total = yearly.reduce((acc, bill) => acc.plus(money(bill.amount)), money("0"));
  return html`<section class="card">
    <div class="card-head"><h2 class="t-h2">Rebuts anuals</h2></div>
    ${
      yearly.length === 0
        ? html`<p class="card-pad t-small t-2">
            Encara no n'hi ha cap de confirmat. Afegeix l'IBI, les assegurances i els altres
            rebuts d'un cop l'any a
            <a href="/e/${code}/previsio/recurrents">${copy.recurrents}</a>, i sortiran aquí i
            a la previsió.
          </p>`
        : html`<ul class="inici-llista">
              ${yearly.map(
                (bill) => html`<li class="li">
                  <div class="m-body">
                    <span class="m-name">${bill.name}</span>
                    <span class="m-meta">${capitalized(formatMonth(bill.day.slice(0, 7)))}</span>
                  </div>
                  <span class="amt num">${estimate(bill.amount)}</span>
                </li>`,
              )}
            </ul>
            <div class="card-foot">
              <span class="t-small">En un any</span>
              <span class="amt num">${estimate(toMoneyString(total))}</span>
            </div>`
    }
  </section>` as Html;
}

export function BillsPage(props: BillsPageProps): Html {
  const { code, calendar } = props;
  return html`
    ${PageHead({ title: copy.rebuts, actions: MonthSteps(props) })} ${BillsList(props)}
    <div class="inici-cos">
      <div>${Year(calendar)}</div>
      <div>${Yearly({ code, yearly: calendar.yearly })}</div>
    </div>
  ` as Html;
}
