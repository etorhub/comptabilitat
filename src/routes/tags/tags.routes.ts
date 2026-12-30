/**
 * Routes of the tags resource.
 *
 * GET /etiquetes → 301 to configuració, section etiquetes.
 * GET /etiquetes/:nom → detail with transactions.
 * GET /etiquetes/:nom/fragment/taula → pagination fragment.
 * POST /etiquetes/:nom/esborra → removes the tag from the whole workspace.
 */

import { Hono } from "hono";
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
  toastOnly,
} from "../../lib/http.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import { loadCategoryMenu } from "../../services/review.ts";
import {
  deleteTagFromWorkspace,
  workspaceTags,
  normalizeTag,
  summaryTag,
} from "../../services/tags.ts";
import { listTransactions } from "../../services/transactions.ts";
import { oobWrapper } from "../../lib/oob.ts";
import type { Html } from "../../lib/html.ts";
import { DetailPlaceholder } from "../transactions/transactions.fragment.ts";
import { DetailTable } from "./tags.fragment.ts";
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
    throw new AppError("L'etiqueta no es valida", 422);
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
    ),
  );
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
