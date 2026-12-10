/**
 * Workspace configuration page.
 */

import { html } from "hono/html";

import { PageHead, Tabs } from "../../components/ui.ts";
import type { Ledger } from "../../db/schema/index.ts";
import type { Html } from "../../lib/html.ts";
import { WorkspaceForm, MembersTable, type MemberView } from "./workspaces.fragment.ts";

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

export function seccioOf(value: string | undefined): Seccio {
  return (SECCIONS as readonly string[]).includes(value ?? "") ? (value as Seccio) : "general";
}

export function SectionNav(props: { code: string; seccio: Seccio }): Html {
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
  members: MemberView[];
  canConfigure: boolean;
}

export function WorkspacePage({ workspace, members, canConfigure }: WorkspacePageProps): Html {
  return html`
    ${PageHead({
      title: "Configuració",
      sub: "El que hi ha aquí val només per a aquest espai.",
    })}

    ${
      canConfigure
        ? WorkspaceForm({ workspace })
        : html`<p class="text-suau">
          Cal ser administrador d'aquest espai per canviar-ne la configuracio.
        </p>`
    }
    ${MembersTable({ members })}
  ` as Html;
}
