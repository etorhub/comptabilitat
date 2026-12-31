/**
 * Alert fragments.
 *
 * `Inbox` is the whole of what an answer can change: the count on the tab,
 * the list, the group of missing bills and what has just been resolved. The
 * page and every mutation draw it with the same function.
 */

import { html, raw } from "hono/html";

import type { Alert, Ledger } from "../../db/schema/index.ts";
import { Amount, EmptyState, Icon, PageHead, type IconName } from "../../components/ui.ts";
import { balance, onDay, recentDay, shortDate } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import { money as decimal } from "../../lib/money.ts";
import { todayLocal } from "../../lib/time.ts";
import type { AlertView, InboxAlert } from "../../services/alert-inbox.ts";
import type { TransactionView } from "../../services/transactions.ts";
import { alertFiltersToQuery, type AlertFilters } from "./alerts.schema.ts";

/** Who is told, and when. It is read from the configuration, never written here. */
export interface Schedule {
  hour: number;
  recipients: number;
  /** Nobody set for this espai: they go to the general ones. */
  general: boolean;
  canSend: boolean;
}

export interface InboxProps {
  workspace: Pick<Ledger, "code" | "name" | "overdraftThreshold">;
  filters: AlertFilters;
  alertList: InboxAlert[];
  pending: number;
  resolved: InboxAlert[];
  schedule: Schedule;
  /** Any answer, dismissing included, needs the editor role. */
  canEdit: boolean;
  /** Whether Configuració opens for them. */
  canConfigure: boolean;
}

const VIEWS: { view: AlertView; label: string }[] = [
  { view: "pendents", label: "Pendents" },
  { view: "tots", label: "Tots" },
  { view: "descartats", label: "Descartats" },
];

const EMPTY: Record<AlertView, { title: string; body?: string }> = {
  pendents: {
    title: "Cap avís pendent.",
    body: "Quan n'hi hagi, sortiran aquí i t'arribaran per correu.",
  },
  tots: { title: "Encara no hi ha hagut cap avís." },
  descartats: { title: "No n'has descartat cap." },
};

export function Inbox(props: InboxProps): Html {
  const { workspace, filters, alertList, pending, resolved, schedule, canConfigure } = props;
  const base = `/e/${workspace.code}/avisos`;
  // Only what waits is grouped: a list of what has passed is read by date.
  const waiting = filters.vista === "pendents";
  const missing = waiting ? alertList.filter(isMissing) : [];
  const others = waiting ? alertList.filter((item) => !isMissing(item)) : alertList;

  return html`<div id="llista-avisos" class="safata">
    ${PageHead({
      title: "Avisos",
      sub: "Un avís per situació. Si canvia, s'actualitza; no se'n crea un altre.",
      actions: html`<span class="seg">
          ${VIEWS.map(
            ({ view, label }) =>
              html`<a
                class="${view === filters.vista ? "is-active" : ""}"
                href="${base}${alertFiltersToQuery({ vista: view })}"
                ${view === filters.vista ? raw('aria-current="page"') : ""}
                >${label}${
                  view === "pendents" && pending > 0
                    ? html` <span class="count">${String(pending)}</span>`
                    : ""
                }</a
              >`,
          )}
        </span>
        ${
          canConfigure
            ? html`<a
                class="btn btn-ghost"
                href="/e/${workspace.code}/configuracio?seccio=avisos"
                >${Icon("sliders", "sm")}Configura</a
              >`
            : ""
        }`,
    })}
    <div class="safata-cos">
      <div class="safata-llista">
        ${
          alertList.length === 0
            ? html`<section class="card card-pad">
                ${EmptyState(EMPTY[filters.vista])}
              </section>`
            : ""
        }
        ${
          others.length === 0
            ? ""
            : html`<section class="card">
                <div class="card-head">
                  <h2 class="t-h2">
                    ${waiting ? "Necessiten una decisió" : VIEWS.find(({ view }) => view === filters.vista)?.label}
                  </h2>
                  <span class="count">${String(others.length)}</span>
                </div>
                ${others.map((item) => AlertCard({ ...props, item }))}
              </section>`
        }
        ${missing.length === 0 ? "" : MissingGroup({ ...props, missing })}
      </div>
      <aside class="safata-costat">
        ${HowWeTell({ code: workspace.code, name: workspace.name, schedule, canConfigure })}
        ${resolved.length === 0 ? "" : ResolvedList(resolved)}
      </aside>
    </div>
  </div>` as Html;
}

const isMissing = ({ alert }: InboxAlert) => alert.type === "recurring_missing";
const isWaiting = (alert: Alert) => alert.status === "new" || alert.status === "read";
const textOf = (value: unknown) => (typeof value === "string" ? value : null);
/** Without its sign, for sentences that already say what the movement is. */
const figure = (amount: string) =>
  html`<span class="amt">${balance(decimal(amount).abs().toFixed(2))}</span>`;

/** The severity as an icon. The word is for whoever does not see it. */
function look(alert: Alert): { tone: string; icon: IconName; word: string } {
  if (alert.severity === "critical") return { tone: "neg", icon: "alert", word: "Urgent" };
  if (alert.severity === "info") return { tone: "neutral", icon: "clock", word: "Informatiu" };
  return {
    tone: "warn",
    icon:
      alert.type === "recurring_amount_change" || alert.type === "utility_spike"
        ? "trend"
        : "alert",
    word: "Atenció",
  };
}

/** What happened, in the words of this page. Unknown numbers fall back to the mail's text. */
function wording(item: InboxAlert, threshold: string): { title: unknown; body: unknown } {
  const { alert, series } = item;
  const { payload } = alert;

  if (alert.type === "projected_overdraft") {
    const day = textOf(payload.breach_day);
    const amount = textOf(payload.breach_amount);
    const cause = textOf(payload.cause);
    if (day !== null && amount !== null) {
      return {
        title: `Possible descobert ${onDay(day)}`,
        body: html`Amb els rebuts confirmats, el saldo baixaria a
          <span class="amt neg-strong">${balance(amount)}</span>, per sota del llindar de
          <span class="amt">${balance(threshold)}</span>.
          ${cause === null ? "" : html`El rebut que el fa baixar és <b>${cause}</b>.`}`,
      };
    }
  }

  if (alert.type === "recurring_amount_change") {
    const now = textOf(payload.new_amount);
    const was = textOf(payload.previous_amount);
    if (now !== null && was !== null) {
      const up = decimal(now).abs().gt(decimal(was).abs());
      return {
        title: `${series?.label ?? alert.title.split(":")[0]}: l'import ha ${up ? "pujat" : "baixat"}`,
        body: html`L'últim ha estat de ${figure(now)}; l'habitual era ${figure(was)}. Si és el
        nou import, la previsió s'hi ajusta.`,
      };
    }
  }

  return { title: alert.title, body: alert.body };
}

function History({ alert, since, updated, before }: InboxAlert): Html {
  const today = todayLocal();
  const day = (value: string) => recentDay(value, today).toLocaleLowerCase("ca");
  const said = before.map(({ day: when, amount }) =>
    when === null ? (amount === null ? "" : balance(amount)) : shortDate(when),
  );
  return html`<p class="avis-historia">
    ${Icon("clock", "xs")}<span
      >Detectat ${day(since)}${updated === null ? "" : ` · actualitzat ${day(updated)}`}${
        alert.type === "projected_overdraft" && said.length > 0
          ? html` · abans deia ${said.filter(Boolean).map((value) => html`<s>${value}</s> `)}`
          : ""
      }</span
    >
  </p>` as Html;
}

function AlertCard(props: InboxProps & { item: InboxAlert }): Html {
  const { item, workspace, filters, canEdit } = props;
  const { alert } = item;
  const { tone, icon, word } = look(alert);
  const { title, body } = wording(item, workspace.overdraftThreshold);
  const url = `/e/${workspace.code}/avisos/${alert.id}`;
  const query = alertFiltersToQuery(filters);

  return html`<article id="avis-${alert.id}" class="avis">
    <span class="sev sev-${tone}" role="img" aria-label="${word}">${Icon(icon)}</span>
    <div class="avis-text">
      <h3 class="t-h3">
        ${title}${
          alert.status === "new"
            ? html` <span class="avis-punt" role="img" aria-label="No llegit"></span>`
            : ""
        }
      </h3>
      <p class="t-body t-2">${body}</p>
      ${History(item)}
    </div>
    <div class="avis-accions" hx-target="#llista-avisos" hx-swap="outerHTML">
      ${isWaiting(alert) ? Answers({ alert, url, query, canEdit }) : PastState(item)}
    </div>
  </article>` as Html;
}

function PastState({ alert, waitUntil }: InboxAlert): Html {
  const label =
    alert.status === "resolved"
      ? "Resolt"
      : waitUntil === null
        ? "Descartat"
        : `Torna ${onDay(waitUntil)}`;
  return html`<span class="pill pill-neutral"
    >${alert.status === "resolved" ? Icon("check") : ""}${label}</span
  >` as Html;
}

function Answers(props: { alert: Alert; url: string; query: string; canEdit: boolean }): Html {
  const { alert, url, query, canEdit } = props;

  if (alert.type === "recurring_amount_change" && canEdit) {
    return html`<button
        type="button"
        class="btn btn-primary btn-sm"
        hx-post="${url}/import-nou${query}"
      >
        És el nou import
      </button>
      <button type="button" class="btn btn-sm" hx-post="${url}/puntual${query}">
        És puntual
      </button>` as Html;
  }

  if (alert.type === "utility_spike") {
    return html`<button
        type="button"
        class="btn btn-primary btn-sm"
        hx-post="${url}/obre"
        hx-swap="none"
      >
        Mira per què
      </button>
      ${
        canEdit
          ? html`<button type="button" class="btn btn-sm" hx-post="${url}/puntual${query}">
                És puntual
              </button>
              ${Dismiss({ alert, url, query })}`
          : ""
      }` as Html;
  }

  return html`${
    alert.type === "projected_overdraft"
      ? html`<button
            type="button"
            class="btn btn-primary btn-sm"
            hx-post="${url}/obre"
            hx-swap="none"
          >
            Veure la previsió
          </button>`
      : ""
  }
  ${canEdit ? Dismiss({ alert, url, query }) : ""}` as Html;
}

function Dismiss(props: { alert: Alert; url: string; query: string }): Html {
  return html`<button
    type="button"
    class="btn btn-ghost btn-sm btn-icon"
    aria-label="Descarta «${props.alert.title}»"
    hx-post="${props.url}/descarta${props.query}"
  >
    ${Icon("x", "sm")}
  </button>` as Html;
}

// --- Missing bills ---------------------------------------------------------

function MissingGroup(props: InboxProps & { missing: InboxAlert[] }): Html {
  const { missing, workspace, canEdit } = props;
  const one = missing.length === 1;
  return html`<section class="card">
    <div class="card-head">
      <div class="avis-grup">
        <span class="sev sev-neutral" role="img" aria-label="Informatiu">${Icon("clock")}</span>
        <div>
          <h2 class="t-h3">
            ${
              one
                ? "1 moviment previst no ha arribat"
                : `${missing.length} moviments previstos no han arribat`
            }
          </h2>
          <p class="t-caption">${one ? "Potser ha" : "Potser han"} arribat amb un altre nom o un altre import.</p>
        </div>
      </div>
    </div>
    <ul class="llista-neta">
      ${missing.map((item) => MissingRow({ code: workspace.code, item, canEdit }))}
    </ul>
    ${
      canEdit
        ? html`<div class="card-foot">
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              hx-post="/e/${workspace.code}/avisos/no-arribats/descarta"
              hx-target="#llista-avisos"
              hx-swap="outerHTML"
            >
              ${one ? "Descarta'l" : "Descarta'ls tots"}
            </button>
          </div>`
        : ""
    }
  </section>` as Html;
}

export function MissingRow(props: {
  code: string;
  item: InboxAlert;
  canEdit: boolean;
  /** «Ja ha arribat…» is open, with the movements it could be. */
  candidates?: TransactionView[] | undefined;
}): Html {
  const { code, item, canEdit, candidates } = props;
  const { alert, series } = item;
  const url = `/e/${code}/avisos/${alert.id}`;
  const label = series?.label ?? alert.title.split(":")[0] ?? "";
  const expected = textOf(alert.payload.expected_date);

  return html`<li id="avis-${alert.id}" class="avis-falta">
    <span class="m-name">${label}</span>
    <span class="t-small t-2 num">${expected === null ? "" : shortDate(expected)}</span>
    <span class="avis-falta-import">${series ? Amount(series.expectedAmount) : ""}</span>
    ${
      canEdit && series !== null
        ? html`<div class="avis-falta-accions">
            <button
              type="button"
              class="btn btn-sm"
              aria-expanded="${candidates === undefined ? "false" : "true"}"
              hx-get="${url}/fragment/${candidates === undefined ? "arribat" : "fila"}"
              hx-target="#avis-${alert.id}"
              hx-swap="outerHTML"
            >
              ${candidates === undefined ? "Ja ha arribat…" : "Tanca"}
            </button>
            <details class="accions-fila" name="accions-avis">
              <summary
                class="btn btn-ghost btn-sm btn-icon"
                aria-label="Més opcions per a ${label}"
              >
                ${Icon("more", "sm")}
              </summary>
              <div class="accions-menu" hx-target="#llista-avisos" hx-swap="outerHTML">
                <button type="button" hx-post="${url}/espera">Espera una setmana més</button>
                <button
                  type="button"
                  hx-post="${url}/no-recurrent"
                  hx-confirm="«${label}» deixarà d'entrar a la previsió i de generar avisos. Vols continuar?"
                >
                  Ja no és recurrent
                </button>
              </div>
            </details>
          </div>`
        : ""
    }
    ${candidates === undefined ? "" : Candidates({ url, candidates })}
  </li>` as Html;
}

function Candidates({ url, candidates }: { url: string; candidates: TransactionView[] }): Html {
  if (candidates.length === 0) {
    return html`<p class="avis-candidats t-small t-2">
      No hi ha cap moviment recent que hi pugui correspondre.
    </p>` as Html;
  }
  return html`<div class="avis-candidats">
    <p class="t-small t-2">Quin és?</p>
    <ul class="llista-neta">
      ${candidates.map(
        (movement) =>
          html`<li>
            <button
              type="button"
              class="avis-candidat"
              hx-post="${url}/arribat"
              hx-vals="${JSON.stringify({ moviment: movement.id })}"
              hx-target="#llista-avisos"
              hx-swap="outerHTML"
            >
              <span class="t-small t-2 num">${shortDate(movement.bookingDate)}</span>
              <span class="m-name">${movement.description}</span>
              ${Amount(movement.amount)}
            </button>
          </li>`,
      )}
    </ul>
  </div>` as Html;
}

// --- Beside the list -------------------------------------------------------

function HowWeTell(props: {
  code: string;
  name: string;
  schedule: Schedule;
  canConfigure: boolean;
}): Html {
  const { code, name, schedule, canConfigure } = props;
  const { recipients, general } = schedule;
  const people = recipients === 1 ? "1 persona" : `${recipients} persones`;
  const who = !schedule.canSend
    ? "Ara no surt cap correu: el servidor no el té configurat"
    : recipients === 0
      ? "Ara no hi ha ningú que en rebi el correu"
      : general
        ? `Per correu als destinataris generals (${people})`
        : `Per correu a ${people} de ${name}`;

  return html`<section class="card card-pad safata-bloc">
    <h2 class="t-h3">Com t'avisem</h2>
    <ul class="llista-neta">
      <li>${Icon("clock", "sm")}Resum diari a les ${String(schedule.hour).padStart(2, "0")}:00</li>
      <li>${Icon("alert", "sm")}Un descobert nou, o que empitjora, de seguida</li>
      <li>${Icon("bell", "sm")}Els urgents que encara no han sortit, cada hora</li>
      <li>${Icon("users", "sm")}${who}</li>
    </ul>
    ${
      canConfigure
        ? html`<a class="btn btn-sm" href="/e/${code}/configuracio?seccio=avisos">Canvia-ho</a>`
        : ""
    }
  </section>` as Html;
}

function ResolvedList(resolved: InboxAlert[]): Html {
  const today = todayLocal();
  return html`<section class="card card-pad safata-bloc">
    <h2 class="t-h3">Resolts aquesta setmana</h2>
    <ul class="llista-neta">
      ${resolved.map(
        ({ alert, series }) =>
          html`<li>
            ${Icon("check", "sm")}<span>${resolvedText(alert, series?.label)}</span>
            <span class="t-caption"
              >${recentDay(alert.updatedAt.toISOString().slice(0, 10), today)}</span
            >
          </li>`,
      )}
    </ul>
  </section>` as Html;
}

function resolvedText(alert: Alert, label: string | undefined): string {
  const name = label ?? alert.title.split(":")[0] ?? "";
  if (alert.type === "projected_overdraft") return "Ja no es preveu cap descobert";
  if (alert.type === "recurring_missing") return `${name}: ja no s'espera`;
  if (alert.type === "recurring_amount_change") return `${name}: import revisat`;
  return alert.title;
}
