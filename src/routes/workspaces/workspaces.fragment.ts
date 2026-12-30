/**
 * Fragments of the workspace configuration.
 */

import { html, raw } from "hono/html";

import { Field, fieldError, type FieldErrors } from "../../components/form.ts";
import { CategoryChip, Icon, Notice } from "../../components/ui.ts";
import { colorNearState, espaiStyle, espaiUi } from "../../lib/espai-color.ts";
import { LEDGER_ROLES, type Ledger, type LedgerRole } from "../../db/schema/index.ts";
import { DataTable } from "../../components/views.ts";
import type { Html } from "../../lib/html.ts";
import { oobAttributes } from "../../lib/oob.ts";
import type { WorkspaceUpdate } from "./workspaces.schema.ts";

const ROLE_NAMES: Record<LedgerRole, string> = {
  viewer: "Pot mirar",
  editor: "Pot classificar",
  admin: "Pot configurar",
};

export interface MemberView {
  userId: number;
  email: string;
  fullName: string;
  role: LedgerRole;
}

/** The settings that save on their own, one request each. The keys are the wire format. */
export type SettingName = keyof WorkspaceUpdate;

interface SettingProps {
  workspace: Ledger;
  /** What the person typed, when it was refused. Otherwise the stored value is drawn. */
  typed?: string | undefined;
  errors?: FieldErrors | undefined;
}

const TEXT_SETTINGS: Record<
  Exclude<SettingName, "color" | "overdraft_threshold">,
  { tag: string; value: (workspace: Ledger) => string; required?: boolean; help?: string }
> = {
  name: { tag: "Nom", value: (w) => w.name, required: true },
  description: { tag: "Descripció", value: (w) => w.description },
};

export function Setting(props: SettingProps & { name: SettingName }): Html {
  const { name, workspace, typed, errors } = props;
  if (name === "color") return ColorSetting({ workspace, errors });
  if (name === "overdraft_threshold") return ThresholdSetting({ workspace, typed, errors });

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

/** Who gets this espai's alerts. Each address is added and removed on its own. */
export function Recipients({ workspace, typed, errors }: SettingProps): Html {
  const action = `/e/${workspace.code}/configuracio/destinataris`;
  const error = fieldError(errors, "correu");
  const nobody = workspace.alertRecipients.length === 0;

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
      ${workspace.alertRecipients.map(
        (address) => html`<span class="pill pill-neutral"
          >${address}<button
            type="button"
            class="pill-treu"
            aria-label="Treu ${address}"
            hx-post="${action}/treu"
            hx-vals="${JSON.stringify({ adreca: address })}"
            hx-params="adreca"
          >
            ${Icon("x", "xs")}
          </button></span
        >`,
      )}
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

export function MembersTable({ members }: { members: MemberView[] }): Html {
  return html`<section class="superficie targeta">
    <h2>Qui hi entra</h2>
    <p class="text-suau nota">
      L'accés es dona des de <a href="/administracio">Accés</a>, que és on hi ha
      tots els espais alhora.
    </p>
    ${DataTable({
      columns: html`<th>Persona</th>
        <th>Acces</th>` as Html,
      rows: members.map(
        (m) =>
          html`<tr>
            <td>
              <span class="nom">${m.fullName || m.email}</span><br />
              <small class="text-suau">${m.email}</small>
            </td>
            <td>${ROLE_NAMES[m.role]}</td>
          </tr>` as Html,
      ),
      empty: "Encara no hi entra ningu mes.",
    })}
  </section>` as Html;
}

/** The roles, in case one day they can be changed from here. */
export const AVAILABLE_ROLES = LEDGER_ROLES;
export { raw };
