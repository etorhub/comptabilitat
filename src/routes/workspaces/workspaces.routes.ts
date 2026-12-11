/**
 * Workspace configuration.
 *
 * Only installation administrators get here (guard in `routes/index.ts`).
 * Inside, only the administrators **of this workspace** can change it; the
 * rest of the installation admins with access can see it.
 */

import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { html } from "hono/html";

import { zodErrors } from "../../components/form.ts";
import { espaiUi } from "../../lib/espai-color.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import {
  accounts,
  ledgers,
  roleAtLeast,
  userLedgerPermissions,
  users,
} from "../../db/schema/index.ts";
import { fragment, page, toast, withOob } from "../../lib/http.ts";
import {
  currentRole,
  currentWorkspace,
  requireWorkspaceAdmin,
} from "../../middleware/workspace.ts";
import { categoryOptions, categoryTree } from "../../services/categories.ts";
import { listTags } from "../../services/tags.ts";
import { CategoriesPage } from "../categories/categories.page.ts";
import { TagsPage } from "../tags/tags.page.ts";
import { WorkspaceForm, MembersTable, type MemberView } from "./workspaces.fragment.ts";
import { SectionNav, WorkspacePage, seccioOf } from "./workspaces.page.ts";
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

function maskedIban(iban: string): string {
  const compact = iban.replace(/\s/g, "");
  return `···· ${compact.slice(-4)}`;
}

workspacesRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  const seccio = seccioOf(c.req.query("seccio"));
  const canEdit = roleAtLeast(currentRole(c), "editor");
  const canConfigure = roleAtLeast(currentRole(c), "admin");

  let body;
  if (seccio === "categories") {
    const [tree, groups] = await Promise.all([
      categoryTree(workspace.id),
      categoryOptions(workspace.id),
    ]);
    body = CategoriesPage({ code: workspace.code, tree, groups, canEdit });
  } else if (seccio === "etiquetes") {
    body = TagsPage({
      code: workspace.code,
      tags: await listTags(workspace.id),
      canEdit,
    });
  } else if (seccio === "comptes") {
    const rows = await db
      .select({
        name: accounts.name,
        product: accounts.product,
        iban: accounts.iban,
        currency: accounts.currency,
      })
      .from(accounts)
      .where(eq(accounts.ledgerId, workspace.id))
      .orderBy(asc(accounts.name));
    body = html`<section>
      <h1>Comptes</h1>
      <ul>
        ${
          rows.length === 0
            ? html`<li>Encara no hi ha cap compte en aquest espai.</li>`
            : rows.map(
                (row) =>
                  html`<li>
                    ${row.name || row.product}
                    <small>${maskedIban(row.iban)} · ${row.currency}</small>
                  </li>`,
              )
        }
      </ul>
    </section>`;
  } else if (seccio === "membres") {
    body = MembersTable({ members: await members(workspace.id) });
  } else if (seccio === "avisos") {
    body = html`<section>
      <h1>Avisos</h1>
      <p class="text-suau">
        El llindar i qui rep el correu quan la previsió el travessa. La safata
        dels avisos és a Avisos.
      </p>
      ${canConfigure ? WorkspaceForm({ workspace }) : html`<p>Cal ser administrador d'aquest espai.</p>`}
    </section>`;
  } else {
    body = WorkspacePage({
      workspace,
      members: await members(workspace.id),
      canConfigure,
    });
  }

  return page(
    c,
    await workspacePage(
      c,
      "Configuració",
      html`${SectionNav({ code: workspace.code, seccio })}${body}`,
      { legacy: false, forceLight: true },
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
