/**
 * Route registry.
 *
 * Two levels, as the Python API had:
 *
 *   - cross-cutting: sign-in, password, users, connections, workspaces;
 *   - per-workspace, under `/e/:codi`, all behind the middleware that checks
 *     access.
 *
 * Resources are added here as they are migrated. While one is missing, its
 * URL gives a 404, which is the right answer.
 */

import { Hono, type Context } from "hono";

import type { LedgerKind } from "../db/schema/index.ts";
import { moved } from "../lib/http.ts";
import { alertsRoutes } from "./alerts/alerts.routes.ts";
import { billsRoutes } from "./bills/bills.routes.ts";
import { callbackRoute, connectionsRoutes } from "./connections/connections.routes.ts";
import { analyticsRoutes } from "./analytics/analytics.routes.ts";
import { authRoutes } from "./auth/auth.routes.ts";
import { categoriesRoutes } from "./categories/categories.routes.ts";
import { reportsExportRoutes, transactionsExportRoutes } from "./exports/exports.routes.ts";
import { homeRoutes } from "./home/home.routes.ts";
import { jobsRoutes } from "./jobs/jobs.routes.ts";
import { recurringRoutes } from "./recurring/recurring.routes.ts";
import { savingsRoutes } from "./savings/savings.routes.ts";
import { searchRoutes } from "./search/search.routes.ts";
import { tagsRoutes } from "./tags/tags.routes.ts";
import { transactionsRoutes } from "./transactions/transactions.routes.ts";
import { subscriptionsRoutes } from "./subscriptions/subscriptions.routes.ts";
import { usersRoutes } from "./users/users.routes.ts";
import { utilitiesRoutes } from "./utilities/utilities.routes.ts";
import { workspacesRoutes } from "./workspaces/workspaces.routes.ts";
import { requireAdmin, requireUser } from "../middleware/session.ts";
import {
  currentWorkspace,
  requireWorkspaceAdmin,
  workspaceMiddleware,
} from "../middleware/workspace.ts";

/** The written reports lived at `/resums`. They went with the local model. */
function toInformes(c: Context) {
  return moved(c, `/e/${currentWorkspace(c).code}/informes`);
}

/** Hangs some routes behind the espai's own "Pot configurar" role. */
function withConfigure(routes: Hono): Hono {
  const sub = new Hono();
  sub.use("*", requireWorkspaceAdmin);
  sub.route("/", routes);
  return sub;
}

/** Where the espai has Estalvi off, its pages are not there. */
function withSavings(routes: Hono): Hono {
  const sub = new Hono();
  sub.use("*", (c, next) =>
    currentWorkspace(c).savingsEnabled ? next() : Promise.resolve(c.notFound()),
  );
  sub.route("/", routes);
  return sub;
}

/** A page that only one kind of espai has. In the other it is not there. */
function withKind(kind: LedgerKind, routes: Hono): Hono {
  const sub = new Hono();
  sub.use("*", (c, next) =>
    currentWorkspace(c).kind === kind ? next() : Promise.resolve(c.notFound()),
  );
  sub.route("/", routes);
  return sub;
}

/** Installation administration: a session, and being an administrator. */
function adminApp(routes: Hono): Hono {
  const sub = new Hono();
  sub.use("*", requireUser);
  sub.use("*", requireAdmin);
  sub.route("/", routes);
  return sub;
}

export function registerRoutes(app: Hono): void {
  // --- Cross-cutting -------------------------------------------------------
  app.route("/", authRoutes);
  app.route("/", homeRoutes);

  // The return from the bank after strong authentication. **Unauthenticated
  // and exempt from CSRF**: whoever arrives here comes from the bank and
  // carries no token of ours. What protects it is the single-use `eb_auth_state`.
  app.route("/", callbackRoute);

  // --- Installation administration -----------------------------------------
  //
  // Managing banks and users grants access to no workspace: they are separate things.
  //
  // Mind the mount point: an `app.route("/", admin)` with a `use("*")` inside
  // **applies the guard to the whole application**, not just to its own
  // routes, and would lock non-administrators out of the program. The guard
  // hangs off the sub-program and is mounted already under `/usuaris`.
  const userList = adminApp(usersRoutes);
  const connections = adminApp(connectionsRoutes);
  const jobs = adminApp(jobsRoutes);
  // The canonical pages are under /administracio. The old paths stay so the
  // existing posts and the 301 of each index keep working. The more specific
  // mounts have to come first: a `/:id` on usuaris would otherwise swallow them.
  app.route("/administracio/bancs", connections);
  app.route("/administracio/tasques", jobs);
  app.route("/administracio", userList);
  app.route("/usuaris", userList);
  app.route("/connexions", connections);
  app.route("/feines", jobs);

  // --- Inside a workspace --------------------------------------------------
  //
  // Everything hanging off here goes first through `requireUser` and through
  // the middleware that resolves the workspace and checks access. No data
  // route queries the `ledgers` table on its own.
  const workspace = new Hono();
  workspace.use("*", requireUser);
  workspace.use("*", workspaceMiddleware);

  // Every member reads Avisos. Configuring is for whoever has the role in
  // this espai: administering the installation is neither needed nor enough.
  // The guard goes on each sub-program, not on the whole `espai`: a `use("*")`
  // here would close off Dashboard, Transactions and the rest.
  workspace.route("/avisos", alertsRoutes);
  workspace.route("/categories", withConfigure(categoriesRoutes));
  workspace.route("/etiquetes", withConfigure(tagsRoutes));
  workspace.route("/configuracio", withConfigure(workspacesRoutes));
  workspace.route("/cerca", searchRoutes);
  workspace.route("/moviments", transactionsRoutes);
  workspace.route("/previsio/recurrents", recurringRoutes);
  workspace.route("/recurrents", recurringRoutes);
  workspace.route("/estalvi", withSavings(savingsRoutes));
  workspace.route("/subscripcions", withKind("personal", subscriptionsRoutes));
  workspace.route("/rebuts", withKind("expenses", billsRoutes));
  workspace.route("/subministraments", utilitiesRoutes);
  // Downloads hang off Transactions and Reports, which is where they come
  // from. Each program knows only its own routes: before, a single one was
  // mounted at both URLs and each download answered twice, once at its own
  // and once at a junk one (`/moviments/informe.xlsx`).
  workspace.route("/moviments", transactionsExportRoutes);
  workspace.route("/informes", reportsExportRoutes);

  workspace.get("/resums", toInformes);
  workspace.get("/resums/fragment/:name", toInformes);
  workspace.get("/resums/:periode", toInformes);

  // Analytics carries the workspace root, the reports and the forecast.
  workspace.route("/", analyticsRoutes);

  app.route("/e/:codi", workspace);
}
