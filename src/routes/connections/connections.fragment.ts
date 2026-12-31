/**
 * Bank connection fragments.
 */

import { html, raw } from "hono/html";

import type { ConnectionStatus, Ledger, SyncRun } from "../../db/schema/index.ts";
import { isSyncFinished } from "../../db/schema/index.ts";
import { Amount, EmptyState, Icon, StatusPill, type IconName } from "../../components/ui.ts";
import { config } from "../../lib/config.ts";
import type { Html } from "../../lib/html.ts";
import type { ConnectionToDelete } from "../../services/connections.ts";
import { syncedAt, untilDay } from "../../lib/format.ts";
import { oobAttributes } from "../../lib/oob.ts";
import { poll, pollExhausted } from "../../lib/polling.ts";

const STATES: Record<
  ConnectionStatus,
  { label: string; tone: "ok" | "warn" | "neg" | "neutral"; icon?: IconName }
> = {
  pending: { label: "Pendent d'autoritzar", tone: "neutral" },
  active: { label: "Activa", tone: "ok", icon: "check" },
  expired: { label: "Consentiment caducat", tone: "neg", icon: "alert" },
  revoked: { label: "Revocada", tone: "neutral" },
  error: { label: "Amb error", tone: "neg", icon: "alert" },
};

/** From this many days to the end of the consent, the countdown is a warning. */
export const CONSENT_WARNING_DAYS = 15;

export interface AccountView {
  id: number;
  name: string;
  ibanMasked: string;
  currency: string;
  ledgerId: number | null;
  balance: string | null;
  isActive: boolean;
}

export interface ConnectionView {
  id: number;
  name: string;
  aspspName: string;
  status: ConnectionStatus;
  validUntil: Date | null;
  lastSyncAt: Date | null;
  lastError: string;
  daysToExpiry: number | null;
  accountList: AccountView[];
}

export interface ListProps {
  connections: ConnectionView[];
  workspaces: Ledger[];
  oob?: boolean;
}

export function List({ connections, workspaces, oob = false }: ListProps): Html {
  const several = connections.length > 1;
  return html`<div ${oobAttributes("llista-connexions", oob)} class="bancs">
    ${several ? SelectionBar() : ""} ${DeleteSlot({ card: null })}
    ${
      connections.length === 0
        ? html`<section class="card card-pad">
            ${EmptyState({ title: "Encara no hi ha cap banc connectat." })}
          </section>`
        : connections.map((connection) => Card({ connection, workspaces, selectable: several }))
    }
  </div>` as Html;
}

/**
 * What to do with the marked cards. The checkboxes live in the cards, which
 * have forms of their own, so they join this one through `form`. It shows
 * itself when one is marked, in CSS.
 */
function SelectionBar(): Html {
  return html`<form
    id="bancs-seleccio"
    class="bulkbar bancs-barra"
    aria-label="Connexions seleccionades"
    hx-get="/connexions/fragment/esborra"
    hx-target="#esborra-bancs"
    hx-swap="outerHTML show:window:top"
  >
    <span>Connexions marcades</span>
    <button type="submit" class="btn btn-danger btn-sm">
      ${Icon("trash", "sm")}Esborra les marcades
    </button>
    <button type="reset" class="btn btn-ghost btn-sm">Desmarca-les</button>
  </form>` as Html;
}

const slotId = (card: number | null) => (card === null ? "esborra-bancs" : `esborra-${card}`);

/** Where the question opens: inside one card, or above the list for several. */
export function DeleteSlot({ card }: { card: number | null }): Html {
  return html`<div id="${slotId(card)}" hidden></div>` as Html;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const movementsText = (n: number) =>
  n === 0 ? "cap moviment" : count(n, "moviment importat", "moviments importats");

/** The question before deleting: what goes, and above all what stays. */
export function DeleteConfirm({
  card,
  targets,
}: {
  card: number | null;
  targets: ConnectionToDelete[];
}): Html {
  const id = slotId(card);
  const only = targets.length === 1 ? targets[0] : undefined;
  const withAccounts = targets.some((target) => target.accounts > 0);
  const query = card === null ? "" : `?targeta=${card}`;

  return html`<form
    id="${id}"
    class="banc-esborra${card === null ? " card" : ""}"
    aria-labelledby="${id}-titol"
    hx-post="/connexions/esborra"
    hx-target="#llista-connexions"
    hx-swap="outerHTML"
    hx-disabled-elt="find button[type=submit]"
  >
    <h3 class="t-h3" id="${id}-titol">
      ${only ? `Esborrar la connexió amb ${only.aspspName}?` : `Esborrar ${targets.length} connexions?`}
    </h3>
    <ul class="banc-esborra-llista">
      ${targets.map(
        (target) =>
          html`<li>
            <input type="hidden" name="id" value="${target.id}" />
            <b>${target.aspspName}</b>:
            ${
              target.accounts === 0
                ? "sense cap compte"
                : `${count(target.accounts, "compte", "comptes")}, ${movementsText(target.movements)}`
            }
          </li>`,
      )}
    </ul>
    ${
      withAccounts
        ? html`<ul class="banc-esborra-efectes">
            <li>
              ${Icon("check", "sm")}<span
                ><b>Els moviments es conserven</b> al seu espai, amb les categories, les
                etiquetes i les notes.</span
              >
            </li>
            <li>
              ${Icon("alert", "sm")}<span
                >No s'hi importarà res més. El saldo d'aquests comptes deixa de sumar al total de
                l'espai, i els seus rebuts surten de la previsió.</span
              >
            </li>
            <li>
              ${Icon("refresh", "sm")}<span
                >Si tornes a connectar el banc, els comptes recuperen l'espai i l'històric.</span
              >
            </li>
          </ul>`
        : html`<p class="t-small t-2">No s'hi ha importat res, així que no es perd res.</p>`
    }
    <div class="toolbar">
      <button type="submit" class="btn btn-danger btn-sm">
        ${only ? "Esborra la connexió" : `Esborra ${targets.length} connexions`}
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        autofocus
        hx-disabled-elt="this"
        hx-get="/connexions/fragment/esborra${query}"
        hx-params="none"
        hx-target="#${id}"
        hx-swap="outerHTML"
      >
        Cancel·la
      </button>
    </div>
  </form>` as Html;
}

export function Card({
  connection,
  workspaces,
  selectable = false,
}: {
  connection: ConnectionView;
  workspaces: Ledger[];
  selectable?: boolean;
}): Html {
  const state = STATES[connection.status];
  const base = `/connexions/${connection.id}`;
  const pending = connection.status === "pending";

  return html`<section id="connexio-${connection.id}" class="card admin-taula">
    <div class="banc-cap">
      ${
        selectable
          ? html`<label class="banc-marca"
              ><input
                type="checkbox"
                name="id"
                value="${connection.id}"
                form="bancs-seleccio"
                autocomplete="off"
                aria-label="Marca ${connection.aspspName}"
            /></label>`
          : ""
      }
      <span class="av av-lg" aria-hidden="true"
        >${connection.aspspName.slice(0, 1).toLocaleUpperCase("ca")}</span
      >
      <div class="banc-dades">
        <div class="toolbar">
          <h2 class="t-h3">${connection.aspspName}</h2>
          ${StatusPill(state)}
          <span class="t-caption">
            ${
              connection.lastSyncAt
                ? `Última importació ${syncedAt(connection.lastSyncAt)}`
                : "Encara no s'ha importat res"
            }
          </span>
        </div>
        ${Consent(connection)}
      </div>
      <div class="toolbar banc-accions">
        ${
          pending
            ? ""
            : html`<form
          hx-post="${base}/sincronitza"
          hx-target="#sync-${connection.id}"
          hx-swap="outerHTML"
        >
          <button
            type="submit"
            class="btn btn-sm"
            hx-indicator="this"
            hx-disabled-elt="this"
            ${connection.status !== "active" ? raw("disabled") : ""}
          >
            ${Icon("refresh", "sm")}Sincronitza
          </button>
        </form>`
        }
        <form hx-post="/connexions/autoritza" hx-swap="none" hx-disabled-elt="find button">
          <input type="hidden" name="connection_id" value="${connection.id}" />
          <button type="submit" class="btn btn-ghost btn-sm">
            ${pending ? "Continua l'autorització" : "Renova el consentiment"}
          </button>
        </form>
        <button
          type="button"
          class="btn btn-ghost btn-sm banc-treu"
          aria-label="Esborra la connexió amb ${connection.aspspName}"
          hx-get="/connexions/fragment/esborra?targeta=${connection.id}&id=${connection.id}"
          hx-target="#esborra-${connection.id}"
          hx-swap="outerHTML"
        >
          ${Icon("trash", "sm")}Esborra
        </button>
      </div>
    </div>
    ${DeleteSlot({ card: connection.id })}
    ${
      connection.lastError
        ? html`<p class="banc-error" role="alert">${connection.lastError}</p>`
        : ""
    }
    <div id="sync-${connection.id}"></div>
    ${AccountsTable({ accountList: connection.accountList, workspaces })}
  </section>` as Html;
}

/** How much of the consent is left. Only an active one is counting down. */
function Consent({ status, validUntil, daysToExpiry }: ConnectionView): Html | "" {
  if (status !== "active" || validUntil === null || daysToExpiry === null) return "";
  const left = Math.max(0, daysToExpiry);
  const near = left <= CONSENT_WARNING_DAYS;
  const width = Math.min(100, Math.round((left / config.ebConsentDays) * 100));
  const days = left === 0 ? "caduca avui" : left === 1 ? "1 dia" : `${left} dies`;
  const text = `Consentiment ${untilDay(validUntil)} · ${days}`;

  return html`<div class="banc-consentiment${near ? " is-prop" : ""}">
    <span class="bar" aria-hidden="true"><span style="width:${width}%"></span></span>
    ${
      near
        ? StatusPill({ tone: "warn", label: text, icon: "alert" })
        : html`<span class="t-caption">${text}</span>`
    }
  </div>` as Html;
}

export function AccountsTable({
  accountList,
  workspaces,
}: {
  accountList: AccountView[];
  workspaces: Ledger[];
}): Html {
  if (accountList.length === 0) {
    return html`<p class="banc-buit t-muted">
      Encara no s'ha importat cap compte d'aquesta connexió.
    </p>` as Html;
  }
  return html`<div class="tbl-wrap">
    <table class="tbl">
      <thead>
        <tr>
          <th scope="col">Compte</th>
          <th scope="col" class="r">Saldo</th>
          <th scope="col">Espai</th>
        </tr>
      </thead>
      <tbody>
        ${accountList.map((account) => AccountRow({ account, workspaces }))}
      </tbody>
    </table>
  </div>` as Html;
}

export function AccountRow({
  account,
  workspaces,
}: {
  account: AccountView;
  workspaces: Ledger[];
}): Html {
  // Moving an account is the longest request in the application, hundreds of
  // reclassified movements, so the select stays disabled while it lasts.
  return html`<tr id="compte-${account.id}">
    <td class="banc-compte">
      <span class="m-name">${account.name}</span>
      <span class="m-meta num">${account.ibanMasked}</span>
    </td>
    <td class="r">
      ${
        account.balance === null
          ? html`<span class="t-muted">Sense saldo</span>`
          : Amount(account.balance, "balance")
      }
    </td>
    <td>
      <select
        class="select${account.ledgerId === null ? " is-buit" : ""}"
        name="ledger_id"
        id="espai-compte-${account.id}"
        aria-label="Espai de ${account.name}"
        autocomplete="off"
        hx-post="/connexions/comptes/${account.id}/espai"
        hx-target="#compte-${account.id}"
        hx-swap="outerHTML"
        hx-trigger="change"
        hx-disabled-elt="this"
        hx-confirm="Moure un compte d'espai n'esborra les classificacions i les torna a calcular. Vols continuar?"
      >
        <option value="" ${account.ledgerId === null ? raw("selected") : ""}>Sense espai</option>
        ${workspaces.map(
          (workspace) =>
            html`<option
              value="${workspace.id}"
              ${account.ledgerId === workspace.id ? raw("selected") : ""}
            >
              ${workspace.name}
            </option>`,
        )}
      </select>
      ${
        account.ledgerId === null
          ? html`<p class="t-caption">Fins que no en tingui, els moviments no es veuen enlloc.</p>`
          : ""
      }
      ${
        account.isActive
          ? ""
          : html`<p class="t-caption">
              El banc ja no comparteix aquest compte: no s'hi importa res i el saldo no suma.
            </p>`
      }
    </td>
  </tr>` as Html;
}

/**
 * The state of an import in progress.
 *
 * **This is one of the application's two polls** (the other being the one for
 * jobs in progress at `/feines`), and it stops in two ways: when the job
 * finishes, the fragment that comes back no longer carries a trigger; and if
 * it never finishes, the attempt counter runs out and says so. That second
 * net is there because the first is no use when the process dies halfway and
 * the row stays `running` forever. See `lib/polling.ts`.
 */
export function SyncState({
  connectionId,
  run,
  attempt = 0,
}: {
  connectionId: number;
  run: SyncRun | null;
  attempt?: number;
}): Html {
  if (run === null) {
    return html`<div id="sync-${connectionId}"></div>` as Html;
  }

  const finished = isSyncFinished(run.status);
  const exhausted = !finished && pollExhausted(attempt);

  return html`<div
    id="sync-${connectionId}"
    class="sync-estat ${finished ? "" : "sync-corrent"}"
    ${
      finished
        ? ""
        : poll({
            url: `/connexions/${connectionId}/fragment/sync`,
            target: `#sync-${connectionId}`,
            attempt,
          })
    }
    role="status"
    aria-live="polite"
  >
    ${
      exhausted
        ? html`<strong>S'ha deixat de comprovar</strong>
          <span class="t-small t-2">
            Fa massa estona que dura. El manteniment de cada nit tanca les
            importacions encallades; recarrega la pàgina per tornar-hi.
          </span>`
        : ""
    }
    ${
      finished
        ? html`
          <strong>${run.status === "failed" ? "Ha fallat" : "Fet"}</strong>
          <span class="t-small t-2">
            ${String(run.transactionsInserted)} moviments nous,
            ${String(run.transactionsUpdated)} actualitzats,
            ${String(run.accountsSynced)} comptes
          </span>
          ${run.error ? html`<small class="t-small t-2">${run.error}</small>` : ""}
        `
        : html`
          <span class="filador" aria-hidden="true"></span>
          <span>Important els moviments del banc…</span>
        `
    }
  </div>` as Html;
}

/** It opens nothing here: the bank's own page is where the accounts are picked. */
export function ConnectForm(): Html {
  return html`<form hx-post="/connexions/autoritza" hx-swap="none" hx-disabled-elt="find button">
    <button type="submit" class="btn btn-sm">${Icon("plus", "sm")}Connecta un banc</button>
  </form>` as Html;
}
