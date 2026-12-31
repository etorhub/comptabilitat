/**
 * Builds a page from inside a workspace.
 *
 * Every workspace page goes through here, so the sidebar, the workspace picker
 * and the two counters always come out the same without anyone having to
 * remember.
 */

import type { Context } from "hono";

import { Layout, type SidebarEspai } from "./layout.ts";
import { isApple } from "./search-dialog.ts";
import type { Html } from "../lib/html.ts";
import { switcherFacts } from "../services/balances.ts";
import { counters, countToReview } from "../services/counters.ts";
import { followedUtilities } from "../services/utilities.ts";
import { todayLocal } from "../lib/time.ts";
import { currentUser } from "../middleware/session.ts";
import { currentWorkspace, myWorkspaces } from "../middleware/workspace.ts";

/** The espais in the sidebar's picker, each with its balance and what it has to review. */
export async function sidebarEspais(userId: number): Promise<SidebarEspai[]> {
  const workspaces = await myWorkspaces(userId);
  const [facts, pending] = await Promise.all([
    switcherFacts(workspaces.map((e) => e.id)),
    Promise.all(workspaces.map((e) => countToReview(e.id))),
  ]);
  return workspaces.map((e, i) => ({
    ...e,
    switcher: facts.get(e.id),
    toReview: pending[i] ?? 0,
  }));
}

export async function workspacePage(
  c: Context,
  title: string,
  children: unknown,
  options?: { legacy?: boolean; section?: string },
): Promise<Html> {
  const user = currentUser(c);
  const workspace = currentWorkspace(c);

  const [workspaces, { toReview, newAlerts }, hasUtilities] = await Promise.all([
    sidebarEspais(user.id),
    counters(workspace.id),
    // The other kind has the link anyway.
    workspace.kind === "personal"
      ? followedUtilities(workspace.id, todayLocal()).then((all) => all.length > 0)
      : true,
  ]);

  return Layout({
    title,
    user,
    csrfToken: c.get("csrfToken") ?? "",
    path: c.req.path + new URL(c.req.url).search,
    workspaces,
    workspace,
    toReview,
    newAlerts,
    hasUtilities,
    apple: isApple(c.req.header("user-agent") ?? ""),
    legacy: options?.legacy ?? true,
    ...(options?.section ? { section: options.section } : {}),
    children,
  });
}
