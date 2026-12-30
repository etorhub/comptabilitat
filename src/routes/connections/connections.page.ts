/**
 * Bank connections page.
 */

import { html } from "hono/html";

import { Icon, PageHead } from "../../components/ui.ts";
import { copy } from "../../copy.ts";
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
      title: copy.bancaries,
      sub: copy.administracioSub,
      actions: ConnectForm(),
    })}
    ${callbackResult ? CallbackResult(callbackResult) : ""}
    ${List({ connections, workspaces })}
    <p class="t-caption">
      «Connecta un banc» t'envia al banc perquè t'hi identifiquis i triïs quins comptes
      comparteixes. En tornar, cada compte surt sense espai: fins que no n'hi posis un, els seus
      moviments no es veuen enlloc.
    </p>
  ` as Html;
}

function CallbackResult({ ok, reason }: { ok: boolean; reason: string }): Html {
  return ok
    ? (html`<div class="notice is-info" role="status">
        ${Icon("check")}El banc s'ha connectat. Posa cada compte al seu espai i després prem
        «Sincronitza».
      </div>` as Html)
    : (html`<div class="notice" role="alert">
        ${Icon("alert")}El banc no ha completat
        l'autorització${reason ? html`: ${reason}` : ""}.
      </div>` as Html);
}
