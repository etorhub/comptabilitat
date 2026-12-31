/**
 * Routes of the tags resource.
 *
 * GET /etiquetes → 301 to configuració, section etiquetes.
 * GET /etiquetes/:nom → detail with transactions.
 * GET /etiquetes/:nom/fragment/taula → pagination fragment.
 * GET /etiquetes/fragment/llista → the list, with one of them being renamed.
 * POST /etiquetes/:nom/reanomena → renames the tag in the whole workspace.
 * POST /etiquetes/:nom/esborra → removes the tag from the whole workspace.
 */

import { Hono, type Context } from "hono";
import { html } from "hono/html";

import { workspacePage } from "../../components/workspace-page.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import {
  AppError,
  fragment,
  withOob,
  moved,
  page,
  pushUrl,
  redirect,
  toast,
  toastOnly,
} from "../../lib/http.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import { loadCategoryMenu } from "../../services/review.ts";
import {
  deleteTagFromWorkspace,
  listTags,
  renameTag,
  workspaceTags,
  normalizeTag,
  summaryTag,
} from "../../services/tags.ts";
import { listTransactions } from "../../services/transactions.ts";
import { oobWrapper } from "../../lib/oob.ts";
import type { Html } from "../../lib/html.ts";
import { DetailPlaceholder } from "../transactions/transactions.fragment.ts";
import { DetailTable, TagsList, type TagsListProps } from "./tags.fragment.ts";
import { TagDetailPage } from "./tags.page.ts";
import {
  nameFromRoute,
  PER_PAGE,
  tagDetailQuerySchema,
  tagDetailToQuery,
} from "./tags.schema.ts";

export const tagsRoutes = new Hono();

function validName(value: string | undefined): string {
  const name = nameFromRoute(value);
  try {
    return normalizeTag(name);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("L'etiqueta no és vàlida", 422);
  }
}

async function detailData(ledgerId: number, name: string, query: Record<string, string>) {
  const filters = tagDetailQuerySchema.parse(query);
  const [summary, paged, knownTags] = await Promise.all([
    summaryTag(ledgerId, name),
    listTransactions(ledgerId, {
      accountId: null,
      dateFrom: null,
      dateTo: null,
      categoryIds: [],
      merchantId: null,
      search: "",
      tag: name,
      operationType: [],
      cards: [],
      onlyReview: false,
      onlyUnclassified: false,
      includeTransfers: false,
      limit: PER_PAGE,
      offset: filters.pagina * PER_PAGE,
    }),
    workspaceTags(ledgerId),
  ]);
  return { filters, summary, page: paged, knownTags };
}

// --- Page ------------------------------------------------------------------

tagsRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  return moved(c, `/e/${workspace.code}/configuracio?seccio=etiquetes`);
});

async function list(c: Context, editing?: TagsListProps["editing"]): Promise<Html> {
  const workspace = currentWorkspace(c);
  return TagsList({
    code: workspace.code,
    workspaceName: workspace.name,
    tags: await listTags(workspace.id),
    canEdit: roleAtLeast(currentRole(c), "editor"),
    editing,
  });
}

tagsRoutes.get("/fragment/llista", async (c) => {
  const name = c.req.query("edita");
  return fragment(c, await list(c, name === undefined ? undefined : { name }));
});

// Fragment before :nom so that Hono does not mistake «fragment» for a name.
tagsRoutes.get("/:nom/fragment/taula", async (c) => {
  const workspace = currentWorkspace(c);
  const name = validName(c.req.param("nom"));
  const { page: paged, filters, summary } = await detailData(workspace.id, name, c.req.query());

  pushUrl(
    c,
    `/e/${workspace.code}/etiquetes/${encodeURIComponent(summary.name)}${tagDetailToQuery(filters)}`,
  );

  return fragment(
    c,
    await withOob(
      DetailTable({
        code: workspace.code,
        name: summary.name,
        page: paged,
        canEdit: roleAtLeast(currentRole(c), "editor"),
        query: filters,
      }),
      // The row the panel was about may not be on this page: close it.
      html`<div ${oobWrapper("detall")}>${DetailPlaceholder()}</div>` as Html,
    ),
  );
});

tagsRoutes.get("/:nom", async (c) => {
  const workspace = currentWorkspace(c);
  const name = validName(c.req.param("nom"));
  const [{ page: paged, filters, summary, knownTags }, menu] = await Promise.all([
    detailData(workspace.id, name, c.req.query()),
    loadCategoryMenu(workspace.id),
  ]);

  return page(
    c,
    await workspacePage(
      c,
      summary.name,
      TagDetailPage({
        code: workspace.code,
        summary,
        page: paged,
        canEdit: roleAtLeast(currentRole(c), "editor"),
        query: filters,
        knownTags,
        menu,
      }),
      { section: "Etiquetes" },
    ),
  );
});

tagsRoutes.post("/:nom/reanomena", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const name = validName(c.req.param("nom"));
  const { nom } = await c.req.parseBody();
  const typed = typeof nom === "string" ? nom : "";

  let renamed: string;
  try {
    renamed = await renameTag(workspace.id, name, typed);
  } catch (err) {
    if (!(err instanceof AppError) || err.status !== 422) throw err;
    return fragment(
      c,
      await withOob(
        await list(c, { name, typed, errors: { nom: [err.message] } }),
        toast("No s'ha canviat el nom"),
      ),
      422,
    );
  }

  return fragment(c, await withOob(await list(c), toast(`Ara es diu «${renamed}»`, "success")));
});

/**
 * Removes the tag from every transaction in the workspace and goes back to
 * the list.
 *
 * From the index, the detail and Informes (`torna`): the redirect saves having to decide
 * which piece to redraw.
 */
tagsRoutes.post("/:nom/esborra", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  let name: string;
  try {
    name = validName(c.req.param("nom"));
  } catch (err) {
    if (err instanceof AppError) return toastOnly(c, err.message, err.status);
    throw err;
  }

  await deleteTagFromWorkspace(workspace.id, name);
  const { torna } = await c.req.parseBody();
  return redirect(
    c,
    torna === "informes"
      ? `/e/${workspace.code}/informes?tab=etiquetes`
      : `/e/${workspace.code}/etiquetes`,
  );
});
