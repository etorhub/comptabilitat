/**
 * Bank connections page.
 */

import { html } from "hono/html";

import { PageHead } from "../../components/ui.ts";
import type { Ledger } from "../../db/schema/index.ts";
import type { Html } from "../../lib/html.ts";
import { ConnectForm, List, type ConnectionView } from "./connections.fragment.ts";

export interface ConnectionsPageProps {
  connections: ConnectionView[];
  workspaces: Ledger[];
  callbackResult?: { ok: boolean; reason: string } | undefined;
}

export function ConnectionsPage({
  connections,
  workspaces,
  callbackResult,
}: ConnectionsPageProps): Html {
  return html`
    ${PageHead({
      title: "Bancs",
      sub: "Les connexions són de la instal·lació, no de cap espai. El que pertany a un espai és el compte.",
    })}

    ${
      callbackResult
        ? callbackResult.ok
          ? html`<p class="form-ok" role="status">
            El banc s'ha connectat. Assigna cada compte al seu espai i despres
            prem «Sincronitza».
          </p>`
          : html`<p class="form-error" role="alert">
            El banc no ha completat l'autoritzacio${callbackResult.reason ? html`: ${callbackResult.reason}` : ""}.
          </p>`
        : ""
    }

    ${ConnectForm()} ${List({ connections, workspaces })}
  ` as Html;
}
