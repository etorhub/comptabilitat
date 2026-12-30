/**
 * Users page.
 */

import { html } from "hono/html";

import { PageHead } from "../../components/ui.ts";
import type { Ledger } from "../../db/schema/index.ts";
import { copy } from "../../copy.ts";
import type { Html } from "../../lib/html.ts";
import { List, type UserView } from "./users.fragment.ts";

export interface UsersPageProps {
  userList: UserView[];
  workspaces: Ledger[];
  me: number;
}

export function UsersPage({ userList, workspaces, me }: UsersPageProps): Html {
  return html`
    ${PageHead({
      title: "Accés",
      sub: copy.administracioSub,
    })}

    ${List({ userList, workspaces, me })}
  ` as Html;
}
