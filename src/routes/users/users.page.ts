/**
 * Users page.
 */

import { html } from "hono/html";

import { PageHead } from "../../components/ui.ts";
import type { Ledger } from "../../db/schema/index.ts";
import type { Html } from "../../lib/html.ts";
import { CreateForm, List, type UserView } from "./users.fragment.ts";

export interface UsersPageProps {
  userList: UserView[];
  workspaces: Ledger[];
  me: number;
}

export function UsersPage({ userList, workspaces, me }: UsersPageProps): Html {
  return html`
    ${PageHead({
      title: "Accés",
      sub: "Qui entra a la instal·lació i a quins espais. L'accés es dona un per un: ser administrador no en dona cap.",
    })}

    ${CreateForm({})} ${List({ userList, workspaces, me })}
  ` as Html;
}
