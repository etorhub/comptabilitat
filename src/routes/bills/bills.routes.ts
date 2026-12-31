/**
 * Rebuts. Only an espai for expenses has it: `withKind` in `routes/index.ts`.
 *
 * GET <base>           → the page, of `?mes=` or of this month.
 * POST <base>/:id/fix  → a new bill becomes a recurrent. Returns the month.
 */

import { Hono, type Context } from "hono";

import { workspacePage } from "../../components/workspace-page.ts";
import { copy } from "../../copy.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import { fragment, idFromRoute, page, toast, withOob } from "../../lib/http.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import { billsCalendar, makeFixed, monthBills } from "../../services/bills.ts";
import { BillsList, type BillsListProps } from "./bills.fragment.ts";
import { BillsPage } from "./bills.page.ts";
import { billsQuerySchema } from "./bills.schema.ts";

export const billsRoutes = new Hono();

async function list(c: Context): Promise<BillsListProps> {
  const { id, code } = currentWorkspace(c);
  const { mes } = billsQuerySchema.parse(c.req.query());
  return {
    code,
    view: await monthBills(id, todayLocal(), mes),
    canEdit: roleAtLeast(currentRole(c), "editor"),
  };
}

billsRoutes.get("/", async (c) => {
  const [props, calendar] = await Promise.all([
    list(c),
    billsCalendar(currentWorkspace(c).id, todayLocal()),
  ]);
  return page(
    c,
    await workspacePage(c, copy.rebuts, BillsPage({ ...props, calendar }), { legacy: false }),
  );
});

billsRoutes.post("/:id/fix", requireEditor, async (c) => {
  const id = idFromRoute(c.req.param("id"), "Aquest rebut no existeix");
  const name = await makeFixed(currentWorkspace(c).id, id);
  return fragment(
    c,
    await withOob(
      BillsList(await list(c)),
      toast(`${name} s'espera cada mes. Pots canviar-ho a Recurrents.`, "success"),
    ),
  );
});
