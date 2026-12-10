/**
 * Workspace configuration.
 *
 * Only installation administrators get here (guard in `routes/index.ts`).
 * Inside, only the administrators **of this workspace** can change it; the
 * rest of the installation admins with access can see it.
 */

import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";

import { zodErrors } from "../../components/form.ts";
import { espaiUi } from "../../lib/espai-color.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import { ledgers, roleAtLeast, userLedgerPermissions, users } from "../../db/schema/index.ts";
import { fragment, page, toast, withOob } from "../../lib/http.ts";
import {
  currentRole,
  currentWorkspace,
  requireWorkspaceAdmin,
} from "../../middleware/workspace.ts";
import { WorkspaceForm, type MemberView } from "./workspaces.fragment.ts";
import { WorkspacePage } from "./workspaces.page.ts";
import { workspaceUpdateSchema } from "./workspaces.schema.ts";

export const workspacesRoutes = new Hono();

async function members(ledgerId: number): Promise<MemberView[]> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      fullName: users.fullName,
      role: userLedgerPermissions.role,
    })
    .from(userLedgerPermissions)
    .innerJoin(users, eq(users.id, userLedgerPermissions.userId))
    .where(eq(userLedgerPermissions.ledgerId, ledgerId))
    .orderBy(asc(users.email));
  return rows;
}

workspacesRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);

  return page(
    c,
    await workspacePage(
      c,
      "Espai",
      WorkspacePage({
        workspace,
        members: await members(workspace.id),
        canConfigure: roleAtLeast(currentRole(c), "admin"),
      }),
    ),
  );
});

workspacesRoutes.post("/", requireWorkspaceAdmin, async (c) => {
  const workspace = currentWorkspace(c);
  const parsed = workspaceUpdateSchema.safeParse(await c.req.parseBody());

  if (!parsed.success) {
    return fragment(
      c,
      await withOob(
        WorkspaceForm({ workspace, errors: zodErrors(parsed.error) }),
        toast("Revisa el formulari"),
      ),
      422,
    );
  }

  const [updatedOne] = await db
    .update(ledgers)
    .set({
      name: parsed.data.name,
      description: parsed.data.description,
      color: parsed.data.color,
      colorUi: espaiUi(parsed.data.color),
      overdraftThreshold: parsed.data.overdraft_threshold,
      alertRecipients: parsed.data.alert_recipients,
    })
    .where(eq(ledgers.id, workspace.id))
    .returning();

  return fragment(
    c,
    await withOob(
      WorkspaceForm({ workspace: updatedOne ?? workspace, done: true }),
      toast("Configuracio desada", "success"),
    ),
  );
});
