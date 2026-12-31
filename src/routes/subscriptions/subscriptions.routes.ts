/**
 * Subscripcions. Only a personal espai has it: `withKind` in `routes/index.ts`.
 *
 * GET <base>  → the page. What it lists is changed in Recurrents.
 */

import { Hono } from "hono";

import { workspacePage } from "../../components/workspace-page.ts";
import { copy } from "../../copy.ts";
import { page } from "../../lib/http.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentWorkspace } from "../../middleware/workspace.ts";
import { subscriptions } from "../../services/subscriptions.ts";
import { SubscriptionsPage } from "./subscriptions.page.ts";

export const subscriptionsRoutes = new Hono();

subscriptionsRoutes.get("/", async (c) => {
  const { id, code } = currentWorkspace(c);
  const found = await subscriptions(id, todayLocal());
  return page(
    c,
    await workspacePage(c, copy.subscripcions, SubscriptionsPage({ code, found }), {
      legacy: false,
    }),
  );
});
