/**
 * Fragments of the bills resource.
 */

import { html } from "hono/html";

import { Amount, EmptyState, StatusPill, type IconName } from "../../components/ui.ts";
import { balance, estimate, rounded, shortDate } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money, toMoneyString } from "../../lib/money.ts";
import type { BillState, BillView, MonthBills } from "../../services/bills.ts";

const STATE: Record<
  BillState,
  { label: string; tone: "ok" | "warn" | "neg" | "info" | "neutral"; icon: IconName }
> = {
  missing: { label: "No ha arribat", tone: "neg", icon: "alert" },
  changed: { label: "Import diferent", tone: "warn", icon: "alert" },
  new: { label: "Nou", tone: "info", icon: "info" },
  arrived: { label: "Arribat", tone: "ok", icon: "check" },
  pending: { label: "Pendent", tone: "neutral", icon: "clock" },
};

const daysLate = (days: number) => (days === 1 ? "1 dia tard" : `${days} dies tard`);

/** What is behind the state, in words. */
export function billNote(bill: BillView): string {
  if (bill.state === "missing") return daysLate(bill.daysLate);
  if (bill.state === "new") return "El primer càrrec d'aquesta empresa";
  if (bill.state === "changed" && bill.amount !== null && bill.expected !== null) {
    const away = money(bill.amount).minus(money(bill.expected));
    return `${rounded(away.abs())} ${away.isNegative() ? "menys" : "més"} del previst`;
  }
  return bill.categoryName ?? "Sense categoria";
}

export const needsLook = (bill: BillView) =>
  bill.state === "missing" || bill.state === "changed" || bill.state === "new";

const expectedText = (bill: BillView) =>
  bill.expected === null
    ? "—"
    : bill.isEstimate
      ? estimate(bill.expected)
      : balance(bill.expected);

function Action({
  code,
  month,
  bill,
  canEdit,
}: {
  code: string;
  month: string;
  bill: BillView;
  canEdit: boolean;
}): Html | "" {
  const link = (href: string, text: string) =>
    html`<a class="btn btn-sm" href="/e/${code}/${href}">${text}</a>` as Html;
  if (bill.state === "missing") return link("avisos", "Mira l'avís");
  if (bill.state === "changed") {
    return bill.utilityId === null
      ? link("previsio/recurrents", "Mira el recurrent")
      : link(`subministraments/${bill.utilityId}`, "Per què");
  }
  if (bill.state !== "new" || !canEdit) return "";
  if (!bill.canBeFixed) {
    return link(
      `moviments?des=${bill.day}&fins=${bill.day}&moviment=${bill.transactionId}`,
      "Classifica'l",
    );
  }
  return html`<button
    type="button"
    class="btn btn-sm"
    hx-post="/e/${code}/rebuts/${bill.transactionId}/fix?mes=${month}"
    hx-target="#rebuts-mes"
    hx-swap="outerHTML"
    hx-disabled-elt="this"
  >
    És un rebut fix
  </button>` as Html;
}

export interface BillsListProps {
  code: string;
  view: MonthBills;
  canEdit: boolean;
}

/** The month's bills. The answer above them changes with them. */
export function BillsList({ code, view, canEdit }: BillsListProps): Html {
  const { bills, month, proposals } = view;
  return html`<div id="rebuts-mes" class="rebuts-mes">
    ${BillsLead(view)}
    <section class="card rebuts-taula" aria-label="Rebuts del mes">
      ${
        bills.length === 0
          ? EmptyState({
              title: "Aquest mes no hi ha cap rebut",
              body: "Aquí hi surten els recurrents confirmats i els càrrecs d'empreses noves.",
            })
          : html`<div class="tbl-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>Rebut</th>
                <th>Dia</th>
                <th class="r">Previst</th>
                <th class="r">Cobrat</th>
                <th>Estat</th>
                <th><span class="nomes-lectors">Què hi pots fer</span></th>
                  </tr>
                </thead>
                <tbody>
                  ${bills.map((bill) => {
                    const state = STATE[bill.state];
                    return html`<tr>
                  <td class="rebut-nom">
                    <span class="m-name">${bill.name}</span>
                    <span class="m-meta">${billNote(bill)}</span>
                  </td>
                  <td class="num t-2 rebut-dia">${shortDate(bill.day)}</td>
                  <td class="r num t-2 rebut-previst">${expectedText(bill)}</td>
                  <td class="r rebut-cobrat">
                    ${bill.amount === null ? "—" : Amount(toMoneyString(money(bill.amount).negated()))}
                  </td>
                  <td class="rebut-estat">${StatusPill(state)}</td>
                  <td class="r rebut-accio">${Action({ code, month, bill, canEdit })}</td>
                </tr>` as Html;
                  })}
                </tbody>
              </table>
            </div>`
      }
    </section>
    ${
      proposals > 0
        ? html`<p class="t-small t-2">
            Hi ha
            <a href="/e/${code}/previsio/recurrents"
              >${proposals === 1 ? "1 recurrent" : `${proposals} recurrents`} per confirmar</a
            >. Fins que no el confirmes, un rebut no surt a la llista.
          </p>`
        : ""
    }
  </div>` as Html;
}

/** How the month stands, in a sentence. Also for the card of Resum. */
export function billsAnswer({ bills, arrived }: MonthBills): string {
  if (bills.length === 0) return "Aquest mes no s'espera cap rebut.";
  const looks = bills.filter(needsLook).length;
  const came =
    arrived === bills.length
      ? bills.length === 1
        ? "Ha arribat l'únic rebut del mes"
        : `Han arribat els ${bills.length} rebuts del mes`
      : arrived === 0
        ? `Encara no ha arribat cap dels ${bills.length} rebuts del mes`
        : arrived === 1
          ? `Ha arribat 1 dels ${bills.length} rebuts del mes`
          : `Han arribat ${arrived} dels ${bills.length} rebuts del mes`;
  if (looks === 0) return `${came}, i tot quadra.`;
  return `${came}, i ${looks === 1 ? "1 demana" : `${looks} demanen`} que hi miris.`;
}

function BillsLead(view: MonthBills): Html {
  const pending = view.bills.filter((bill) => bill.state === "pending");
  const left = toMoneyString(
    pending.reduce((total, bill) => total.plus(money(bill.expected ?? "0")), money("0")),
  );
  return html`<div class="previsio-resposta resum-resposta">
    <p>${billsAnswer(view)}</p>
    <p class="page-sub">
      ${balance(view.charged)}
      cobrats${pending.length > 0 ? `, i uns ${rounded(left)} encara per arribar` : ""}.
    </p>
  </div>` as Html;
}
