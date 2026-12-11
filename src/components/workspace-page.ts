/**
 * Builds a page from inside a workspace.
 *
 * Every workspace page goes through here, so the sidebar, the workspace picker
 * and the two counters always come out the same without anyone having to
 * remember.
 */

import type { Context } from "hono";

import { Layout } from "./layout.ts";
import type { Html } from "../lib/html.ts";
import { switcherFacts } from "../services/balances.ts";
import { counters } from "../services/counters.ts";
import { currentUser } from "../middleware/session.ts";
import { currentWorkspace, myWorkspaces } from "../middleware/workspace.ts";

export async function workspacePage(
  c: Context,
  title: string,
  children: unknown,
  options?: { legacy?: boolean; forceLight?: boolean },
): Promise<Html> {
  const user = currentUser(c);
  const workspace = currentWorkspace(c);

  const [workspaces, { toReview, newAlerts }] = await Promise.all([
    myWorkspaces(user.id),
    counters(workspace.id),
  ]);
  const facts = await switcherFacts(workspaces.map((e) => e.id));

  return Layout({
    title,
    user,
    csrfToken: c.get("csrfToken") ?? "",
    path: c.req.path + new URL(c.req.url).search,
    workspaces: workspaces.map((e) => ({ ...e, switcher: facts.get(e.id) })),
    workspace,
    toReview,
    newAlerts,
    legacy: options?.legacy ?? true,
    forceLight: options?.forceLight ?? options?.legacy ?? true,
    children,
  });
}
