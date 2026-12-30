/**
 * Workspace configuration.
 *
 * Only installation administrators get here (guard in `routes/index.ts`).
 * Inside, only the administrators **of this workspace** can change it; the
 * rest of the installation admins with access can see it.
 */

import { and, asc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { html } from "hono/html";

import { zodErrors } from "../../components/form.ts";
import { espaiUi } from "../../lib/espai-color.ts";
import { EspaiColor, EspaiSwitch } from "../../components/layout.ts";
import { sidebarEspais, workspacePage } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import {
  accounts,
  ledgers,
  roleAtLeast,
  userLedgerPermissions,
  users,
} from "../../db/schema/index.ts";
import { maskIban } from "../../lib/format.ts";
import { AppError, fragment, page, toast, withOob } from "../../lib/http.ts";
import { currentUser } from "../../middleware/session.ts";
import {
  currentRole,
  currentWorkspace,
  requireWorkspaceAdmin,
} from "../../middleware/workspace.ts";
import { categoryTree } from "../../services/categories.ts";
import { listTags } from "../../services/tags.ts";
import { CategoriesPage } from "../categories/categories.page.ts";
import { treeViewSchema } from "../categories/categories.schema.ts";
import { TagsList } from "../tags/tags.fragment.ts";
import {
  ColorPreview,
  Recipients,
  MembersTable,
  Setting,
  SettingsTitle,
  type MemberView,
} from "./workspaces.fragment.ts";
import { SETTINGS, WorkspacePage, seccioOf } from "./workspaces.page.ts";
import {
  colorPreviewSchema,
  recipientSchema,
  workspaceUpdateSchema,
} from "./workspaces.schema.ts";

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
  const seccio = seccioOf(c.req.query("seccio"));
  const canEdit = roleAtLeast(currentRole(c), "editor");
  const canConfigure = roleAtLeast(currentRole(c), "admin");

  let children;
  if (seccio === "categories") {
    children = CategoriesPage({
      code: workspace.code,
      tree: await categoryTree(workspace.id),
      view: treeViewSchema.parse(c.req.query()),
      canEdit,
    });
  } else if (seccio === "etiquetes") {
    children = TagsList({
      code: workspace.code,
      workspaceName: workspace.name,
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
    children = html`<section>
      <h2>Comptes</h2>
      <ul>
        ${
          rows.length === 0
            ? html`<li>Encara no hi ha cap compte en aquest espai.</li>`
            : rows.map(
                (row) =>
                  html`<li>
                    ${row.name || row.product}
                    <small>${maskIban(row.iban)} · ${row.currency}</small>
                  </li>`,
              )
        }
      </ul>
    </section>`;
  } else if (seccio === "membres") {
    children = MembersTable({ members: await members(workspace.id) });
  }

  return page(
    c,
    await workspacePage(
      c,
      "Configuració",
      WorkspacePage({ workspace, seccio, canConfigure, children }),
      // The sections that keep a page of their own are still drawn with the old palette.
      { legacy: false, lightBody: SETTINGS[seccio] === undefined },
    ),
  );
});

workspacesRoutes.get("/fragment/previa-color", (c) => {
  const parsed = colorPreviewSchema.safeParse(c.req.query());
  if (!parsed.success) throw new AppError("El color no és vàlid", 422);
  return fragment(c, ColorPreview(parsed.data.color));
});

workspacesRoutes.post("/", requireWorkspaceAdmin, async (c) => {
  const workspace = currentWorkspace(c);
  const body = await c.req.parseBody();
  const name = workspaceUpdateSchema.keyof().options.find((key) => key in body);
  if (name === undefined) throw new AppError("No hi ha res per desar", 422);

  const parsed = workspaceUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return fragment(
      c,
      await withOob(
        Setting({
          name,
          workspace,
          typed: String(body[name]),
          errors: zodErrors(parsed.error),
        }),
        toast("No s'ha desat. Revisa el camp."),
      ),
      422,
    );
  }

  const { data } = parsed;
  const [updatedOne] = await db
    .update(ledgers)
    .set({
      name: data.name,
      description: data.description,
      color: data.color,
      colorUi: data.color === undefined ? undefined : espaiUi(data.color),
      overdraftThreshold: data.overdraft_threshold,
    })
    .where(eq(ledgers.id, workspace.id))
    .returning();
  const updated = updatedOne ?? workspace;

  const shell =
    data.name === undefined && data.color === undefined
      ? []
      : [
          SettingsTitle(updated, true),
          EspaiColor(updated, true),
          EspaiSwitch(await sidebarEspais(currentUser(c).id), updated, true),
        ];

  return fragment(
    c,
    await withOob(
      Setting({ name, workspace: updated }),
      ...shell,
      toast("S'ha desat.", "success"),
    ),
  );
});

workspacesRoutes.post("/destinataris", requireWorkspaceAdmin, async (c) => {
  const workspace = currentWorkspace(c);
  const body = await c.req.parseBody();
  const typed = typeof body.correu === "string" ? body.correu : "";
  // Leaving the field empty is not an attempt to add somebody.
  if (typed.trim() === "") return fragment(c, Recipients({ workspace }));

  const parsed = recipientSchema.safeParse(body);
  if (!parsed.success) {
    return fragment(
      c,
      await withOob(
        Recipients({ workspace, typed, errors: zodErrors(parsed.error) }),
        toast("No s'ha afegit. Revisa l'adreça."),
      ),
      422,
    );
  }

  const address = parsed.data.correu;
  // In one statement, so two people adding at once do not lose an address.
  const [updated] = await db
    .update(ledgers)
    .set({ alertRecipients: sql`array_append(${ledgers.alertRecipients}, ${address})` })
    .where(
      and(
        eq(ledgers.id, workspace.id),
        sql`not exists (
          select 1 from unnest(${ledgers.alertRecipients}) as r(address)
          where lower(r.address) = lower(${address})
        )`,
      ),
    )
    .returning();

  return fragment(
    c,
    await withOob(
      Recipients({ workspace: updated ?? workspace }),
      updated
        ? toast(`S'ha afegit ${address}.`, "success")
        : toast(`${address} ja hi era.`, "info"),
    ),
  );
});

workspacesRoutes.post("/destinataris/treu", requireWorkspaceAdmin, async (c) => {
  const workspace = currentWorkspace(c);
  const { adreca } = await c.req.parseBody();
  const address = typeof adreca === "string" ? adreca : "";
  const [updated] = await db
    .update(ledgers)
    .set({ alertRecipients: sql`array_remove(${ledgers.alertRecipients}, ${address})` })
    .where(eq(ledgers.id, workspace.id))
    .returning();

  return fragment(
    c,
    await withOob(
      Recipients({ workspace: updated ?? workspace }),
      toast(`S'ha tret ${address}.`, "success"),
    ),
  );
});
