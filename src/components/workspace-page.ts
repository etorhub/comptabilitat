/**
 * Builds a page from inside a workspace.
 *
 * Every workspace page goes through here, so the sidebar, the workspace picker
 * and the two counters always come out the same without anyone having to
 * remember.
 */

import type { Context } from "hono";

import { EspaiNav, Layout, type SidebarEspai } from "./layout.ts";
import { isApple } from "./search-dialog.ts";
import type { Ledger } from "../db/schema/index.ts";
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

/** Whether the menu needs Subministraments. An espai for expenses always has it. */
async function hasUtilities(workspace: Ledger): Promise<boolean> {
  if (workspace.kind === "expenses") return true;
  return (await followedUtilities(workspace.id, todayLocal())).length > 0;
}

/** The menu again, after the kind of espai has changed. */
export async function espaiNav(workspace: Ledger): Promise<Html> {
  const [{ toReview, newAlerts }, withUtilities] = await Promise.all([
    counters(workspace.id),
    hasUtilities(workspace),
  ]);
  return EspaiNav({ workspace, toReview, newAlerts, hasUtilities: withUtilities });
}

export async function workspacePage(
  c: Context,
  title: string,
  children: unknown,
  options?: { legacy?: boolean; section?: string },
): Promise<Html> {
  const user = currentUser(c);
  const workspace = currentWorkspace(c);

  const [workspaces, { toReview, newAlerts }, withUtilities] = await Promise.all([
    sidebarEspais(user.id),
    counters(workspace.id),
    hasUtilities(workspace),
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
    hasUtilities: withUtilities,
    apple: isApple(c.req.header("user-agent") ?? ""),
    legacy: options?.legacy ?? true,
    ...(options?.section ? { section: options.section } : {}),
    children,
  });
}
