/**
 * Workspace configuration page.
 */

import { html } from "hono/html";

import { Icon, PageHead, Tabs } from "../../components/ui.ts";
import type { Ledger } from "../../db/schema/index.ts";
import type { Html } from "../../lib/html.ts";
import { Recipients, Setting, SettingsTitle, type SettingName } from "./workspaces.fragment.ts";

export const SECCIONS = [
  "general",
  "avisos",
  "comptes",
  "membres",
  "categories",
  "etiquetes",
] as const;

export type Seccio = (typeof SECCIONS)[number];

const SECCIO_LABEL: Record<Seccio, string> = {
  general: "General",
  avisos: "Avisos",
  comptes: "Comptes",
  membres: "Membres",
  categories: "Categories",
  etiquetes: "Etiquetes",
};

/** The sections made of settings that save on their own. */
export const SETTINGS: Partial<Record<Seccio, SettingName[]>> = {
  general: ["name", "color", "description", "kind", "savings_enabled"],
  avisos: ["overdraft_threshold"],
};

export function seccioOf(value: string | undefined): Seccio {
  return (SECCIONS as readonly string[]).includes(value ?? "") ? (value as Seccio) : "general";
}

function SectionNav(props: { code: string; seccio: Seccio }): Html {
  return Tabs(
    SECCIONS.map((seccio) => ({
      href: `/e/${props.code}/configuracio?seccio=${seccio}`,
      label: SECCIO_LABEL[seccio],
      active: seccio === props.seccio,
    })),
  );
}

export interface WorkspacePageProps {
  workspace: Ledger;
  seccio: Seccio;
  canConfigure: boolean;
  /** The section, when it is one of those with a page of its own. */
  children?: unknown;
}

export function WorkspacePage(props: WorkspacePageProps): Html {
  const { workspace, seccio, canConfigure, children } = props;
  const settings = SETTINGS[seccio];

  return html`
    ${PageHead({
      title: SettingsTitle(workspace),
      sub: "Tot el que hi ha aquí només afecta aquest espai.",
      actions:
        settings && canConfigure
          ? html`<span class="es-desa-sol">${Icon("check", "sm")}Els canvis es desen sols</span>`
          : undefined,
    })}
    ${SectionNav({ code: workspace.code, seccio })}
    ${
      settings
        ? html`<section class="card card-pad configuracio-camps">
            <h2 class="t-h2">${SECCIO_LABEL[seccio]}</h2>
            ${
              canConfigure
                ? html`${settings.map((name) => Setting({ name, workspace }))}
                  ${seccio === "avisos" ? Recipients({ workspace }) : ""}`
                : html`<p class="t-muted">
                    Cal ser administrador d'aquest espai per canviar-ne la configuració.
                  </p>`
            }
          </section>`
        : children
    }
  ` as Html;
}
