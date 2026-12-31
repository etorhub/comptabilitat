/**
 * Inici, and the «you have no workspace» page.
 *
 * Inici is above the espais: it lists the ones the person can open and what
 * waits in each. It belongs to none, so it goes through no espai middleware and
 * reads only what `myWorkspaces()` returns.
 */

import { Hono } from "hono";

import { Layout } from "../../components/layout.ts";
import { sidebarEspais } from "../../components/workspace-page.ts";
import { copy } from "../../copy.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import { page, redirect } from "../../lib/http.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentUser, requireUser } from "../../middleware/session.ts";
import { espaiOverviews } from "../../services/overview.ts";
import { HomePage, NoEspaisPage } from "./home.page.ts";

export const homeRoutes = new Hono();

homeRoutes.get("/", requireUser, async (c) => {
  const user = currentUser(c);
  const workspaces = await sidebarEspais(user.id);
  if (workspaces.length === 0) return redirect(c, "/sense-espais");

  const overviews = await espaiOverviews(workspaces);
  const canReview = new Set(
    workspaces.filter(({ role }) => roleAtLeast(role, "editor")).map(({ id }) => id),
  );

  return page(
    c,
    Layout({
      title: copy.inici,
      user,
      csrfToken: c.get("csrfToken") ?? "",
      path: c.req.path,
      workspaces,
      legacy: false,
      children: HomePage({
        personName: user.fullName,
        today: todayLocal(),
        espais: overviews.map((espai) => ({ ...espai, canReview: canReview.has(espai.id) })),
      }),
    }),
  );
});

homeRoutes.get("/sense-espais", requireUser, (c) => {
  const user = currentUser(c);
  return page(
    c,
    Layout({
      title: "Sense espais",
      user,
      csrfToken: c.get("csrfToken") ?? "",
      path: c.req.path,
      workspaces: [],
      children: NoEspaisPage({ isAdmin: user.isAdmin }),
    }),
  );
});
