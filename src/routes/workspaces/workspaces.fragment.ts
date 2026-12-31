/**
 * Fragments of the workspace configuration.
 */

import { html, raw } from "hono/html";

import { Field, fieldError, type FieldErrors } from "../../components/form.ts";
import { CategoryChip, Icon, Notice } from "../../components/ui.ts";
import { colorNearState, espaiStyle, espaiUi } from "../../lib/espai-color.ts";
import {
  LEDGER_KINDS,
  LEDGER_ROLES,
  type Ledger,
  type LedgerKind,
  type LedgerRole,
} from "../../db/schema/index.ts";
import { balance, maskIban } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import type { MoneyString } from "../../lib/money.ts";
import { oobAttributes } from "../../lib/oob.ts";
import type { WorkspaceUpdate } from "./workspaces.schema.ts";

const ROLE_NAMES: Record<LedgerRole, string> = {
  viewer: "Pot veure",
  editor: "Pot classificar",
  admin: "Pot configurar",
};

export interface MemberView {
  userId: number;
  email: string;
  fullName: string;
  role: LedgerRole;
  isActive: boolean;
}

const memberName = (member: MemberView) => member.fullName || member.email;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The settings that save on their own, one request each. The keys are the wire format. */
export type SettingName = keyof WorkspaceUpdate;

interface SettingProps {
  workspace: Ledger;
  /** What the person typed, when it was refused. Otherwise the stored value is drawn. */
  typed?: string | undefined;
  errors?: FieldErrors | undefined;
}

const TEXT_SETTINGS: Record<
  Exclude<SettingName, "color" | "overdraft_threshold" | "kind" | "savings_enabled">,
  { tag: string; value: (workspace: Ledger) => string; required?: boolean; help?: string }
> = {
  name: { tag: "Nom", value: (w) => w.name, required: true },
  description: { tag: "Descripció", value: (w) => w.description },
};

export function Setting(props: SettingProps & { name: SettingName }): Html {
  const { name, workspace, typed, errors } = props;
  if (name === "color") return ColorSetting({ workspace, errors });
  if (name === "overdraft_threshold") return ThresholdSetting({ workspace, typed, errors });

  if (name === "kind") return KindSetting(workspace);
  if (name === "savings_enabled") return SavingsSetting(workspace);

  const { tag, value, required, help } = TEXT_SETTINGS[name];
  return html`<div
    id="camp-${name}"
    class="camp-ajustat"
    hx-post="/e/${workspace.code}/configuracio"
    hx-trigger="change"
    hx-include="this"
    hx-target="this"
    hx-swap="outerHTML"
  >
    ${Field({ name, tag, value: typed ?? value(workspace), errors, required, help })}
  </div>` as Html;
}

const KINDS: Record<LedgerKind, { name: string; what: string }> = {
  personal: {
    name: "Personal",
    what: "Hi entra la nòmina. El Resum diu quant queda, en què se'n va i com va l'estalvi.",
  },
  expenses: {
    name: "De despeses",
    what: "S'hi aporten diners per pagar despeses. El Resum diu si n'hi ha prou amb el que hi entra.",
  },
};

function KindSetting(workspace: Ledger): Html {
  return html`<fieldset
    id="camp-kind"
    class="tipus-espai"
    aria-describedby="tipus-ajuda"
    hx-post="/e/${workspace.code}/configuracio"
    hx-trigger="change"
    hx-include="this"
    hx-target="this"
    hx-swap="outerHTML"
    hx-sync="this:drop"
  >
    <legend class="label">Tipus d'espai</legend>
    ${LEDGER_KINDS.map(
      (kind) => html`<label class="tipus-opcio">
        <input
          type="radio"
          name="kind"
          value="${kind}"
          ${kind === workspace.kind ? raw("checked") : ""}
        />
        <span>
          <span class="t-h3">${KINDS[kind].name}</span>
          <span class="t-small t-2">${KINDS[kind].what}</span>
        </span>
      </label>`,
    )}
    <p class="help" id="tipus-ajuda">
      Canvia el Resum i el menú per a tots els membres, i activa o desactiva Estalvi. Es pot
      desfer: no s'esborra res.
    </p>
  </fieldset>` as Html;
}

/** A box that is off sends nothing, so the request says what it changes to. */
export function SavingsSetting(workspace: Ledger, oob = false): Html {
  const on = workspace.savingsEnabled;
  return html`<div ${oobAttributes("camp-savings_enabled", oob)} class="field">
    <label class="check">
      <input
        type="checkbox"
        id="savings_enabled"
        aria-describedby="estalvi-ajuda"
        ${on ? raw("checked") : ""}
        hx-post="/e/${workspace.code}/configuracio"
        hx-trigger="change"
        hx-vals='{"savings_enabled":"${on ? "0" : "1"}"}'
        hx-target="#camp-savings_enabled"
        hx-swap="outerHTML"
        hx-sync="this:drop"
      />
      <span>Estalvi</span>
    </label>
    <p class="help" id="estalvi-ajuda">
      Objectius mensuals, reptes i segells. Si el desactives, la pestanya desapareix per a tots
      els membres, però no s'esborra res.
    </p>
  </div>` as Html;
}

function ThresholdSetting({ workspace, typed, errors }: SettingProps): Html {
  const error = fieldError(errors, "overdraft_threshold");
  return html`<div
    id="camp-overdraft_threshold"
    class="field${error ? " is-invalid" : ""}"
    hx-post="/e/${workspace.code}/configuracio"
    hx-trigger="change"
    hx-include="this"
    hx-target="this"
    hx-swap="outerHTML"
  >
    <label class="label" for="overdraft_threshold">Llindar de descobert</label>
    <div class="input-affix camp-llindar">
      <input
        id="overdraft_threshold"
        name="overdraft_threshold"
        value="${typed ?? workspace.overdraftThreshold.replace(".", ",")}"
        aria-describedby="llindar-ajuda${error ? " llindar-error" : ""}"
        ${error ? raw('aria-invalid="true"') : ""}
      />
      <span class="affix">€</span>
    </div>
    ${error ? html`<p class="help is-invalid" id="llindar-error" role="alert">${error}</p>` : ""}
    <p class="help" id="llindar-ajuda">
      T'avisem si la previsió baixa d'aquí. Amb línia de crèdit, posa-hi el límit en negatiu.
    </p>
  </div>` as Html;
}

/**
 * Who gets this espai's alerts. Each address is added and removed on its own.
 * The members who do not get them yet are offered by name; nobody is added
 * without a press, and a press wins over the `change` of a half-typed address.
 * `members` are this espai's only: no other espai is named here.
 */
export function Recipients(props: SettingProps & { members: MemberView[] }): Html {
  const { workspace, typed, errors, members } = props;
  const action = `/e/${workspace.code}/configuracio/destinataris`;
  const error = fieldError(errors, "correu");
  const nobody = workspace.alertRecipients.length === 0;
  const suggested = members.filter(
    (member) =>
      member.isActive && !workspace.alertRecipients.some((a) => same(a, member.email)),
  );

  // Enter fires `change` and `submit`: the second one finds the first under way.
  return html`<form
    id="camp-destinataris"
    class="field${error ? " is-invalid" : ""}"
    hx-post="${action}"
    hx-trigger="submit, change from:#correu"
    hx-target="this"
    hx-swap="outerHTML"
    hx-sync="this:drop"
    novalidate
  >
    <label class="label" for="correu">Qui els rep</label>
    <div class="chipbox">
      ${workspace.alertRecipients.map((address) => {
        const member = members.find((m) => same(m.email, address));
        return html`<span class="pill pill-neutral" title="${address}"
          >${member ? memberName(member) : address}<button
            type="button"
            class="pill-treu"
            aria-label="Treu ${address}"
            hx-post="${action}/treu"
            hx-vals="${JSON.stringify({ adreca: address })}"
            hx-params="adreca"
          >
            ${Icon("x", "xs")}
          </button></span
        >`;
      })}
      <input
        id="correu"
        name="correu"
        type="email"
        inputmode="email"
        autocomplete="off"
        placeholder="Afegeix un correu"
        value="${typed ?? ""}"
        aria-describedby="correu-ajuda${error ? " correu-error" : ""}"
        ${error ? raw('aria-invalid="true"') : ""}
      />
    </div>
    ${error ? html`<p class="help is-invalid" id="correu-error" role="alert">${error}</p>` : ""}
    ${
      suggested.length === 0
        ? ""
        : html`<div
            class="membres-suggerits"
            role="group"
            aria-labelledby="membres-suggerits-etiqueta"
          >
            <span class="help" id="membres-suggerits-etiqueta">Membres de l'espai</span>
            ${suggested.map(
              (member) => html`<button
                type="button"
                class="filter"
                title="${member.email}"
                aria-label="Afegeix ${memberName(member)}"
                hx-post="${action}"
                hx-vals="${JSON.stringify({ correu: member.email })}"
                hx-sync="closest form:replace"
              >
                ${Icon("plus", "sm")}<span>${memberName(member)}</span>
              </button>`,
            )}
          </div>`
    }
    <p class="help" id="correu-ajuda">
      ${
        nobody
          ? "Ara no hi ha ningú: els avisos van als destinataris generals de la instal·lació."
          : "Si no hi ha ningú, van als destinataris generals de la instal·lació."
      }
    </p>
  </form>` as Html;
}

const SWATCHES = [
  { swatch: "#2563EB", label: "Blau" },
  { swatch: "#C2410C", label: "Rovell" },
  { swatch: "#0E9384", label: "Verd blavós" },
  { swatch: "#7C3AED", label: "Violeta" },
  { swatch: "#475569", label: "Pissarra" },
];

function ColorSetting({ workspace, errors }: SettingProps): Html {
  const action = `/e/${workspace.code}/configuracio`;
  // A colour input only takes six digits; the column also admits an alpha pair.
  const current = workspace.color.slice(0, 7).toUpperCase();
  const custom = !SWATCHES.some(({ swatch }) => swatch === current);
  const error = fieldError(errors, "color");

  // Two quick picks: the last one wins, instead of the first answer redrawing over it.
  return html`<div
    id="camp-color"
    class="field"
    hx-target="this"
    hx-swap="outerHTML"
    hx-sync="this:replace"
  >
    <span class="label" id="color-etiqueta">Color</span>
    <div class="swatches" role="group" aria-labelledby="color-etiqueta">
      ${SWATCHES.map(
        ({ swatch, label }) => html`<button
          type="button"
          id="color-${swatch.slice(1)}"
          class="swatch${swatch === current ? " is-active" : ""}"
          style="background:${swatch}"
          aria-label="${label}"
          aria-pressed="${swatch === current ? "true" : "false"}"
          hx-post="${action}"
          hx-vals='{"color":"${swatch}"}'
        ></button>`,
      )}
      <label
        class="color-propi"
        hx-post="${action}"
        hx-trigger="change"
        hx-include="#color"
      >
        <input
          type="color"
          id="color"
          name="color"
          class="swatch${custom ? " is-active" : ""}"
          value="${current}"
          hx-get="${action}/fragment/previa-color"
          hx-trigger="input delay:100ms"
          hx-target="#previa-color"
          hx-sync="this:replace"
        />
        Personalitzat
      </label>
    </div>
    ${error ? html`<p class="help is-invalid" role="alert">${error}</p>` : ""}
    ${ColorPreview(current)}
    <p class="help">És el color de les accions d'aquest espai.</p>
  </div>` as Html;
}

const STATE_NAMES = { neg: "vermell", pos: "verd", warn: "ambre" } as const;

/** A colour, saved or not, on the pieces that wear it. The `.app` wrappers re-theme themselves. */
export function ColorPreview(color: string): Html {
  const near = colorNearState(color);
  return html`<div id="previa-color" class="previa-color">
    ${(["light", "dark"] as const).map(
      (theme) => html`<div
        class="app previa-mostra"
        data-theme="${theme}"
        style="${espaiStyle(color)}"
        role="img"
        aria-label="Vista prèvia en ${theme === "light" ? "clar" : "fosc"}"
      >
        <span class="t-caption">${theme === "light" ? "Clar" : "Fosc"}</span>
        <span class="btn btn-primary btn-sm">Accepta</span>
        ${CategoryChip({ name: "Supermercat", state: "suggested", icon: "bulb" })}
        <span class="nav-item is-active">${Icon("list", "sm")}Moviments</span>
      </div>`,
    )}
    ${
      espaiUi(color) === color.toUpperCase()
        ? ""
        : Notice({
            icon: "info",
            children:
              "És massa clar per a text blanc: els botons en fan servir una versió més fosca.",
          })
    }
    ${
      near === null
        ? ""
        : Notice({
            icon: "alert",
            children: `S'assembla al ${STATE_NAMES[near]} que marca els estats. Un altre color es distingirà millor.`,
          })
    }
  </div>` as Html;
}

/** The page's title. It names the espai, so renaming the espai swaps it. */
export function SettingsTitle(workspace: Ledger, oob = false): Html {
  return html`<span ${oobAttributes("titol-configuracio", oob)}
    ><span class="dot dot-lg" style="background:var(--espai)"></span> Configuració de
    ${workspace.name}</span
  >` as Html;
}

function SectionHead(props: { title: string; href: string; link: string }): Html {
  return html`<div class="configuracio-llista-cap">
    <h2 class="t-h2">${props.title}</h2>
    <a class="t-small" href="${props.href}">${props.link}</a>
  </div>` as Html;
}

export interface AccountView {
  name: string;
  bank: string;
  iban: string;
  isActive: boolean;
  /** `null` while the bank has not given one. */
  balance: MoneyString | null;
}

/** Read only: banks and accounts are set up in Administració. */
export function AccountsList({ accounts }: { accounts: AccountView[] }): Html {
  return html`<section class="card card-pad configuracio-llista">
    ${SectionHead({
      title: "Comptes",
      href: "/administracio/bancs",
      link: "Gestiona a Administració",
    })}
    ${
      accounts.length === 0
        ? html`<p class="t-muted">Encara no hi ha cap compte en aquest espai.</p>`
        : html`<ul class="llista-neta">
            ${accounts.map(
              (account) =>
                html`<li class="li">
                  <span class="sev sev-neutral">${Icon("bank")}</span>
                  <div class="m-body">
                    <span class="m-name">${account.name}</span>
                    <span class="m-meta"
                      >${[account.bank, maskIban(account.iban), account.isActive ? "" : "inactiu"].filter(Boolean).join(" · ")}</span
                    >
                  </div>
                  ${
                    account.balance === null
                      ? html`<span class="t-muted">Sense saldo</span>`
                      : html`<span class="amt">${balance(account.balance)}</span>`
                  }
                </li>`,
            )}
          </ul>`
    }
  </section>` as Html;
}

/** Read only: who gets in is decided in Administració. */
export function MembersList(props: { members: MemberView[]; userId: number }): Html {
  return html`<section class="card card-pad configuracio-llista">
    ${SectionHead({ title: "Membres", href: "/administracio", link: "Gestiona l'accés" })}
    <ul class="llista-neta">
      ${props.members.map((member) => {
        const name = memberName(member);
        return html`<li class="li">
          <span class="av av-round av-membre" aria-hidden="true"
            >${name.slice(0, 1).toLocaleUpperCase("ca")}</span
          >
          <div class="m-body">
            <span class="m-name"
              >${name}${member.userId === props.userId ? " (tu)" : ""}</span
            >
            <span class="m-meta">${member.email}</span>
          </div>
          <span class="pill pill-neutral">${ROLE_NAMES[member.role]}</span>
        </li>`;
      })}
    </ul>
  </section>` as Html;
}

/** The roles, in case one day they can be changed from here. */
export const AVAILABLE_ROLES = LEDGER_ROLES;
export { raw };
