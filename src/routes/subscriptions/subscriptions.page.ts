/**
 * Subscripcions: what each one costs in a year, and which ones have gone up.
 */

import { html } from "hono/html";

import { EmptyState, PageHead, StatusPill } from "../../components/ui.ts";
import { copy } from "../../copy.ts";
import { balance, rounded, shortDate } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import type { Subscriptions, SubscriptionView } from "../../services/subscriptions.ts";
import { CADENCES } from "../recurring/recurring.fragment.ts";

const counted = (n: number) => (n === 1 ? "1 subscripció" : `${n} subscripcions`);

export interface SubscriptionsPageProps {
  code: string;
  found: Subscriptions;
}

/** When it comes next, or how late it is. Also for the card of Resum. */
export function nextCharge({ next, daysLate }: SubscriptionView): string {
  if (next === null) return "Sense data";
  if (daysLate > 0) return `No ha arribat. S'esperava el ${shortDate(next)}`;
  return shortDate(next);
}

function risesText({ list, yearlyRise }: Subscriptions): string {
  const rises = list.filter(({ before }) => before !== null).length;
  if (rises === 0) return "Cap no ha pujat de preu en l'últim any.";
  return `${rises === 1 ? "Una ha pujat" : `${rises} han pujat`} de preu en l'últim any: ${rounded(yearlyRise)} més cada any.`;
}

function Row(subscription: SubscriptionView): Html {
  const { name, before, cadence, price, yearlyCost, daysLate } = subscription;
  return html`<tr>
    <td class="subs-nom">
      <span class="m-name">${name}</span>
      ${before === null ? "" : html`<span class="m-meta">Abans, ${balance(before)}</span>`}
    </td>
    <td class="t-2 subs-cada">${CADENCES[cadence]}</td>
    <td class="num subs-propera ${daysLate > 0 ? "resum-tard" : "t-2"}">${nextCharge(subscription)}</td>
    <td class="r num t-2 subs-import">${balance(price)}</td>
    <td class="r subs-any"><span class="amt num">${balance(yearlyCost)}</span></td>
    <td class="r subs-estat">
      ${before === null ? "" : StatusPill({ label: "Ha pujat", tone: "warn", icon: "alert" })}
    </td>
  </tr>` as Html;
}

function List(list: SubscriptionView[]): Html {
  return html`<section class="card subs-taula" aria-label="${copy.subscripcions}">
    <div class="tbl-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Subscripció</th>
            <th>Cada</th>
            <th>Propera</th>
            <th class="r">Import</th>
            <th class="r">En un any</th>
            <th><span class="nomes-lectors">Preu</span></th>
          </tr>
        </thead>
        <tbody>
          ${list.map(Row)}
        </tbody>
      </table>
    </div>
  </section>` as Html;
}

export function SubscriptionsPage({ code, found }: SubscriptionsPageProps): Html {
  const { list, proposals } = found;
  const recurrents = `/e/${code}/previsio/recurrents`;
  return html`
    ${PageHead({ title: copy.subscripcions })}
    ${
      list.length === 0
        ? html`<section class="card">
            ${EmptyState({
              title: "Encara no hi ha cap subscripció",
              body: "Aquí hi surten els recurrents confirmats de la categoria Subscripcions.",
            })}
          </section>`
        : html`<div class="previsio-resposta resum-resposta">
              <p>
                Pagues ${counted(list.length)}:
                ${balance(found.yearlyCost)} l'any, uns ${rounded(found.monthlyCost)} al mes.
              </p>
              <p class="page-sub">${risesText(found)}</p>
            </div>
            ${List(list)}`
    }
    <p class="t-small t-2 subs-peu">
      ${
        proposals > 0
          ? html`Hi ha <a href="${recurrents}">${counted(proposals)} per confirmar</a>.`
          : ""
      }
      Són els recurrents confirmats de la categoria Subscripcions. Es canvien a
      <a href="${recurrents}">${copy.recurrents}</a>.
    </p>
  ` as Html;
}
