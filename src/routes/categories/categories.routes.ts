/**
 * Category routes.
 *
 * Deleting one that has movements is a question before it is an answer: the row
 * turns into a form that asks where they go. A `DELETE` that does not say it is
 * still a **409**, and nothing is lost.
 */

import { Hono, type Context } from "hono";

import { zodErrors } from "../../components/form.ts";
import {
  clearToast,
  fragment,
  idFromRoute,
  moved,
  pushUrl,
  toast,
  withOob,
} from "../../lib/http.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import {
  categoryTree,
  categoryInWorkspace,
  createCategory,
  deletableCategory,
  deleteCategory,
  categoryOptions,
  listCategories,
  renameCategory,
  transactionsOf,
} from "../../services/categories.ts";
import {
  Tree,
  Row,
  EditRow,
  DeleteRow,
  DeletedRow,
  CreateForm,
} from "./categories.fragment.ts";
import {
  categoryCreateSchema,
  categoryDeleteSchema,
  categoryUpdateSchema,
  treeViewSchema,
  treeViewToQuery,
  type TreeView,
} from "./categories.schema.ts";

export const categoriesRoutes = new Hono();

/** What the tree is showing, from the query string of a GET or a DELETE. */
function viewFromQuery(c: Context): TreeView {
  return treeViewSchema.parse({ ...c.req.query(), plegada: c.req.queries("plegada") });
}

/** The same, from the body of a POST or a PATCH. */
async function viewFromBody(c: Context): Promise<TreeView> {
  return treeViewSchema.parse(await c.req.parseBody({ all: true }));
}

/** The whole tree, out of band: a new or a missing row changes the totals too. */
async function freshTree(c: Context, view: TreeView) {
  const workspace = currentWorkspace(c);
  return Tree({
    code: workspace.code,
    tree: await categoryTree(workspace.id),
    view,
    canEdit: true,
    oob: true,
  });
}

async function parentsOf(ledgerId: number, kind: TreeView["kind"]) {
  const all = await listCategories(ledgerId);
  return all.filter((category) => category.parentId === null && category.kind === kind);
}

/** The view of a category, as the table row wants it. */
async function viewOf(id: number, ledgerId: number) {
  const tree = await categoryTree(ledgerId);
  for (const nodes of Object.values(tree)) {
    for (const parent of nodes) {
      if (parent.id === id) {
        return { view: parent, child: false, foldable: parent.children.length > 0 };
      }
      const child = parent.children.find((f) => f.id === id);
      if (child) return { view: child, child: true, foldable: false };
    }
  }
  return null;
}

// --- Page ------------------------------------------------------------------

categoriesRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  return moved(c, `/e/${workspace.code}/configuracio?seccio=categories`);
});

// --- Fragments -------------------------------------------------------------

/** The tree, showing something else. */
categoriesRoutes.get("/fragment/arbre", async (c) => {
  const workspace = currentWorkspace(c);
  const view = viewFromQuery(c);
  pushUrl(c, `/e/${workspace.code}/configuracio?seccio=categories${treeViewToQuery(view)}`);
  return fragment(
    c,
    Tree({
      code: workspace.code,
      tree: await categoryTree(workspace.id),
      view,
      canEdit: roleAtLeast(currentRole(c), "editor"),
    }),
  );
});

/** «Nova categoria»: the form, in the type the tree is showing. */
categoriesRoutes.get("/fragment/nova", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const { kind } = viewFromQuery(c);
  return fragment(
    c,
    CreateForm({ code: workspace.code, kind, parents: await parentsOf(workspace.id, kind) }),
  );
});

/** A single row: used to cancel an edit. */
categoriesRoutes.get("/:id/fragment/fila", async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta categoria no existeix");
  await categoryInWorkspace(id, workspace.id);

  const found = await viewOf(id, workspace.id);
  if (!found) return fragment(c, DeletedRow(id));

  return fragment(
    c,
    await withOob(
      Row({
        code: workspace.code,
        category: found.view,
        canEdit: roleAtLeast(currentRole(c), "editor"),
        child: found.child,
        foldable: found.foldable,
        folded: viewFromQuery(c).folded.includes(id),
      }),
      clearToast(),
    ),
  );
});

/** The row turned into a text field. */
categoriesRoutes.get("/:id/fragment/edicio", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta categoria no existeix");
  await categoryInWorkspace(id, workspace.id);

  const found = await viewOf(id, workspace.id);
  if (!found) return fragment(c, DeletedRow(id));

  return fragment(c, EditRow({ code: workspace.code, category: found.view }));
});

/** The row turned into the question: where do its movements go? */
categoriesRoutes.get("/:id/fragment/esborra", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta categoria no existeix");
  const category = await deletableCategory(id, workspace.id);

  const [found, used, groups] = await Promise.all([
    viewOf(id, workspace.id),
    transactionsOf(id),
    categoryOptions(workspace.id, [id], category.kind),
  ]);
  if (!found) return fragment(c, DeletedRow(id));

  return fragment(c, DeleteRow({ code: workspace.code, category: found.view, used, groups }));
});

// --- Mutations -------------------------------------------------------------

categoriesRoutes.post("/", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const body = await c.req.parseBody();
  const parsed = categoryCreateSchema.safeParse(body);

  const view = await viewFromBody(c);

  if (!parsed.success) {
    return fragment(
      c,
      await withOob(
        CreateForm({
          code: workspace.code,
          kind: view.kind,
          parents: await parentsOf(workspace.id, view.kind),
          errors: zodErrors(parsed.error),
          values: {
            name: typeof body.name === "string" ? body.name : "",
            parent_id: typeof body.parent_id === "string" ? body.parent_id : "",
          },
        }),
        toast("Revisa el formulari", "error"),
      ),
      422,
    );
  }

  await createCategory(workspace.id, {
    name: parsed.data.name,
    kind: parsed.data.kind,
    parentId: parsed.data.parent_id,
    color: parsed.data.color,
    icon: parsed.data.icon,
  });

  // The new one has no movements, so the empties open up to show it. The main
  // swap is a comment: the tree comes with an empty slot for the form.
  return fragment(
    c,
    await withOob(
      "<!-- categoria creada -->",
      await freshTree(c, { ...view, showEmpty: true }),
      toast(`S'ha afegit «${parsed.data.name}»`, "success"),
    ),
  );
});

categoriesRoutes.patch("/:id", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta categoria no existeix");
  const body = await c.req.parseBody();
  const parsed = categoryUpdateSchema.safeParse(body);

  if (!parsed.success) {
    const found = await viewOf(id, workspace.id);
    if (!found) return fragment(c, DeletedRow(id));
    return fragment(
      c,
      await withOob(
        EditRow({
          code: workspace.code,
          category: found.view,
          typed: typeof body.name === "string" ? body.name : "",
          errors: zodErrors(parsed.error),
        }),
        toast("No s'ha canviat el nom", "error"),
      ),
      422,
    );
  }

  await renameCategory(id, workspace.id, parsed.data.name);

  const found = await viewOf(id, workspace.id);
  if (!found) return fragment(c, DeletedRow(id));

  return fragment(
    c,
    await withOob(
      Row({
        code: workspace.code,
        category: found.view,
        canEdit: true,
        child: found.child,
        foldable: found.foldable,
        folded: (await viewFromBody(c)).folded.includes(id),
      }),
      clearToast(),
    ),
  );
});

/**
 * Deletion.
 *
 * With movements in it and no destination, `deleteCategory` throws a 409 and
 * the error handler answers with the `#toast` alone.
 */
categoriesRoutes.delete("/:id", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta categoria no existeix");
  const { destinacio } = categoryDeleteSchema.parse(c.req.query());

  const movedCount = await deleteCategory(id, workspace.id, destinacio);

  // Deleting one changes the parents' accumulated totals, so the tree comes
  // back whole.
  //
  // The main swap is a comment, not `DeletedRow`: a bare `<tr>` ahead of the
  // tree's own `<table>` in the same response corrupts how the browser parses
  // everything after it, and the table that comes back out of band is what
  // silently loses all its rows (see `docs/why.md`). `routes/recurring`
  // already uses a comment for the same reason.
  return fragment(
    c,
    await withOob(
      `<!-- categoria-${id} esborrada -->`,
      await freshTree(c, viewFromQuery(c)),
      toast(
        movedCount === 0
          ? "Categoria esborrada"
          : `Categoria esborrada. ${movedCount === 1 ? "S'ha mogut 1 moviment" : `S'han mogut ${movedCount} moviments`}.`,
        "success",
      ),
    ),
  );
});
