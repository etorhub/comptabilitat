/**
 * Transaction routes.
 *
 * No response here ever draws a raw row: everything goes through
 * `transactionView()`, which is where the masking is applied.
 */

import { and, eq, ne } from "drizzle-orm";
import { Hono } from "hono";

import { ReviewCounter } from "../../components/layout.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import { accounts, categories, roleAtLeast, transactions } from "../../db/schema/index.ts";
import {
  NotFoundError,
  clearToast,
  fragment,
  idFromRoute,
  moved,
  page,
  pushUrl,
  toast,
  toastOnly,
  withOob,
} from "../../lib/http.ts";
import type { Html } from "../../lib/html.ts";
import { currentUser } from "../../middleware/session.ts";
import {
  currentRole,
  currentWorkspace,
  myWorkspaces,
  requireEditor,
} from "../../middleware/workspace.ts";
import {
  categoryInWorkspace,
  categoryOptions,
  createCategory,
} from "../../services/categories.ts";
import { categorizeBulk, categorizeTransaction } from "../../services/categorization.ts";
import {
  acceptProposals,
  acceptReview,
  loadCategoryMenu,
  loadReview,
  undoReview,
} from "../../services/review.ts";
import { skipSentence } from "../../services/review-group.ts";
import { countToReview } from "../../services/counters.ts";
import { addTag, addTagBulk, workspaceTags, removeTag } from "../../services/tags.ts";
import { setReportingDate } from "../../services/reporting-date.ts";
import {
  transactionRow,
  listTransactions,
  transactionInWorkspace,
  cardsAvailable,
} from "../../services/transactions.ts";
import {
  Detail,
  Row,
  ConceptRow,
  ReportingDateRow,
  CardFilter,
  CategoryMenu,
  ReviewRegion,
  UndoToast,
  Table,
} from "./transactions.fragment.ts";
import { ReviewPage, TransactionsPage, reviewUrl } from "./transactions.page.ts";
import {
  acceptProposalsSchema,
  acceptReviewSchema,
  createAndApplySchema,
  bulkCategorizeSchema,
  bulkTagSchema,
  categorizeSchema,
  undoReviewSchema,
  maskSchema,
  reportingDateSchema,
  PER_PAGE,
  tagAddRowSchema,
  tagMutationSchema,
  filtersQuery,
  transactionFiltersSchema,
  transactionFiltersToQuery,
} from "./transactions.schema.ts";

export const transactionsRoutes = new Hono();

async function data(ledgerId: number, query: Record<string, string | string[]>) {
  const filters = transactionFiltersSchema.parse(query);
  const [paged, groups, accountList, knownTags, knownCards] = await Promise.all([
    listTransactions(ledgerId, {
      accountId: filters.compte,
      dateFrom: filters.des,
      dateTo: filters.to,
      categoryIds: filters.categoria === null ? [] : [filters.categoria],
      merchantId: null,
      search: filters.cerca,
      tag: filters.etiqueta,
      operationType: filters.type,
      cards: filters.card,
      onlyReview: filters.revisio,
      onlyUnclassified: filters.sense_classificar,
      includeTransfers: filters.traspassos,
      limit: PER_PAGE,
      offset: filters.pagina * PER_PAGE,
    }),
    categoryOptions(ledgerId),
    db
      .select({ value: accounts.id, text: accounts.name })
      .from(accounts)
      .where(eq(accounts.ledgerId, ledgerId))
      .orderBy(accounts.name),
    workspaceTags(ledgerId),
    cardsAvailable(ledgerId, filters.compte),
  ]);
  return { filters, page: paged, groups, accountList, knownTags, knownCards };
}

/** The category must belong to this workspace. */
async function validCategory(categoryId: number | null, ledgerId: number): Promise<boolean> {
  if (categoryId === null) return true;
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.ledgerId, ledgerId)))
    .limit(1);
  return category !== undefined;
}

// --- Page ------------------------------------------------------------------

transactionsRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  const vista = c.req.query("vista");
  if (vista === "revisar") {
    const fets = readFets(c.req.query("fets"));
    const [board, mine, toReview] = await Promise.all([
      loadReview(workspace.id),
      myWorkspaces(currentUser(c).id),
      countToReview(workspace.id),
    ]);
    return page(
      c,
      await workspacePage(
        c,
        "Moviments",
        ReviewPage({
          code: workspace.code,
          espai: workspace.name,
          groups: board.groups,
          fets,
          canEdit: roleAtLeast(currentRole(c), "editor"),
          others: otherEspais(mine, workspace.id),
          toReview,
          menu: { catalog: board.catalog, recents: board.recents },
        }),
        { legacy: false },
      ),
    );
  }
  const query = filtersQuery(c);
  if (vista === "transferencies") {
    query.type = ["transferencia"];
    query.traspassos = "1";
  }
  const [{ page: paged, filters, groups, accountList, knownTags, knownCards }, toReview, menu] =
    await Promise.all([
      data(workspace.id, query),
      countToReview(workspace.id),
      loadCategoryMenu(workspace.id),
    ]);

  return page(
    c,
    await workspacePage(
      c,
      "Moviments",
      TransactionsPage({
        code: workspace.code,
        page: paged,
        groups,
        accountList,
        filters,
        canEdit: roleAtLeast(currentRole(c), "editor"),
        knownTags,
        knownCards,
        vista: vista === "transferencies" ? "transferencies" : "tots",
        toReview,
        openSearch: new URL(c.req.url).searchParams.has("cerca"),
        menu,
      }),
      { legacy: false },
    ),
  );
});

// --- Fragments -------------------------------------------------------------

transactionsRoutes.get("/fragment/taula", async (c) => {
  const workspace = currentWorkspace(c);
  const {
    page: paged,
    filters,
    groups,
    knownTags,
    knownCards,
  } = await data(workspace.id, filtersQuery(c));

  pushUrl(c, `/e/${workspace.code}/moviments${transactionFiltersToQuery(filters)}`);

  return fragment(
    c,
    await withOob(
      Table({
        code: workspace.code,
        page: paged,
        groups,
        filters,
        canEdit: roleAtLeast(currentRole(c), "editor"),
        knownTags,
      }),
      CardFilter({
        cards: knownCards,
        selected: filters.card,
        oob: true,
      }),
    ),
  );
});

/** A single row, for cancelling an edit. */
transactionsRoutes.get("/:id/fragment/fila", async (c) => {
  const workspace = currentWorkspace(c);
  const transaction = await transactionInWorkspace(
    idFromRoute(c.req.param("id"), "Aquest moviment no existeix"),
    workspace.id,
  );
  const [groups, knownTags] = await Promise.all([
    categoryOptions(workspace.id),
    workspaceTags(workspace.id),
  ]);

  return fragment(
    c,
    await withOob(
      Row({
        code: workspace.code,
        transaction,
        groups,
        canEdit: roleAtLeast(currentRole(c), "editor"),
        knownTags,
      }),
      clearToast(),
    ),
  );
});

transactionsRoutes.get("/:id/fragment/detall", async (c) => {
  const workspace = currentWorkspace(c);
  const transaction = await transactionInWorkspace(
    idFromRoute(c.req.param("id"), "Aquest moviment no existeix"),
    workspace.id,
  );
  return fragment(c, Detail({ code: workspace.code, transaction }));
});

/** The row turned into the alias field. */
transactionsRoutes.get("/:id/fragment/concepte", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const transaction = await transactionInWorkspace(
    idFromRoute(c.req.param("id"), "Aquest moviment no existeix"),
    workspace.id,
  );
  return fragment(c, ConceptRow({ code: workspace.code, transaction }));
});

/** The row turned into the reporting-date field. */
transactionsRoutes.get("/:id/fragment/data-comptabilitat", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const transaction = await transactionInWorkspace(
    idFromRoute(c.req.param("id"), "Aquest moviment no existeix"),
    workspace.id,
  );
  return fragment(c, ReportingDateRow({ code: workspace.code, transaction }));
});

// --- Mutations -------------------------------------------------------------

/** Returns the updated row, the review counter and a toast. */
async function rowResponse(
  c: Parameters<typeof fragment>[0],
  workspaceId: number,
  code: string,
  id: number,
  message?: { text: string; to: "success" | "info" },
  extra?: Html,
) {
  const [transaction, groups, toReview, knownTags] = await Promise.all([
    transactionInWorkspace(id, workspaceId),
    categoryOptions(workspaceId),
    countToReview(workspaceId),
    workspaceTags(workspaceId),
  ]);

  return fragment(
    c,
    await withOob(
      Row({ code, transaction, groups, canEdit: true, knownTags }),
      ReviewCounter(toReview, true),
      message ? toast(message.text, message.to) : clearToast(),
      ...(extra ? [extra] : []),
    ),
  );
}

/**
 * Category change of a transaction.
 *
 * This is a person's decision: it is stored with `category_source = 'user'`
 * and no merchant will touch it again. By default it is also remembered for
 * the merchant, which also covers its pending rows that have no category.
 */
transactionsRoutes.post("/:id/categoria", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  const parsed = categorizeSchema.safeParse(await c.req.parseBody());

  if (!parsed.success) return toastOnly(c, "La categoria no es valida", 422);
  if (!(await validCategory(parsed.data.category_id, workspace.id))) {
    return toastOnly(c, "La categoria no es d'aquest espai", 422);
  }

  const row = await transactionRow(id, workspace.id);

  const { alsoApplied } = await categorizeTransaction(id, row, parsed.data.category_id, {
    rememberMerchant: parsed.data.recorda_comerc,
  });
  // Other rows changed too, and only a reload knows the filters they sit under.
  if (alsoApplied > 0) c.header("HX-Refresh", "true");

  return rowResponse(c, workspace.id, workspace.code, id);
});

/**
 * The alias that hides the bank's concept.
 *
 * If the transaction is one leg of a transfer, the alias is set on the other
 * one too: otherwise the same transaction would show masked in one account
 * and in full in the other.
 */
transactionsRoutes.post("/:id/concepte", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  const parsed = maskSchema.safeParse(await c.req.parseBody());

  if (!parsed.success) {
    const transaction = await transactionInWorkspace(id, workspace.id);
    return fragment(
      c,
      await withOob(
        ConceptRow({ code: workspace.code, transaction }),
        toast("El text es massa llarg"),
      ),
      422,
    );
  }

  const row = await transactionRow(id, workspace.id);
  const alias = parsed.data.display_description;

  await db
    .update(transactions)
    .set({ displayDescription: alias })
    .where(eq(transactions.id, id));

  if (row.transferGroupId !== null) {
    await db
      .update(transactions)
      .set({ displayDescription: alias })
      .where(
        and(eq(transactions.transferGroupId, row.transferGroupId), ne(transactions.id, id)),
      );
  }

  return rowResponse(c, workspace.id, workspace.code, id, {
    text: alias === null ? "El concepte del banc torna a ser visible" : "Concepte amagat",
    to: "success",
  });
});

/**
 * The date reports use for this transaction.
 *
 * The bank's booking date is never changed. Empty field = follow the automatic
 * rule again (late salary may move to the next month).
 */
transactionsRoutes.post("/:id/data-comptabilitat", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  const parsed = reportingDateSchema.safeParse(await c.req.parseBody());

  if (!parsed.success) {
    const transaction = await transactionInWorkspace(id, workspace.id);
    return fragment(
      c,
      await withOob(
        ReportingDateRow({ code: workspace.code, transaction }),
        toast("La data no es valida"),
      ),
      422,
    );
  }

  const row = await transactionRow(id, workspace.id);
  await setReportingDate(id, row.bookingDate, parsed.data.data_comptabilitat);

  return rowResponse(c, workspace.id, workspace.code, id, {
    text: "Data dels informes actualitzada",
    to: "success",
  });
});

/**
 * Bulk classification.
 *
 * The ids come from the form's checkboxes, so what gets applied is always
 * what is on screen. This fixes what happened in the React application,
 * where the selection lived in the browser's memory and survived filter and
 * page changes.
 */
transactionsRoutes.post("/bloc", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const body = await c.req.parseBody({ all: true });
  const parsed = bulkCategorizeSchema.safeParse(body);

  if (!parsed.success) {
    return toastOnly(c, "No hi ha cap moviment triat", 422);
  }
  if (!(await validCategory(parsed.data.category_id, workspace.id))) {
    return toastOnly(c, "La categoria no es d'aquest espai", 422);
  }

  // The service does all of it or none, and throws a 404 if any id does not
  // belong to this workspace: a half-done request would leave the user not
  // knowing what changed.
  const { applied } = await categorizeBulk(
    parsed.data.transaction,
    workspace.id,
    parsed.data.category_id,
    { rememberMerchant: parsed.data.recorda_comerc },
  );

  const { page: paged, filters, groups, knownTags } = await data(workspace.id, filtersQuery(c));
  const toReview = await countToReview(workspace.id);

  // The filters arrive in the URL of the `hx-post`, so the table comes back
  // with the same view it had; and the URL is pushed again so that the
  // address bar and what is on screen do not say different things.
  pushUrl(c, `/e/${workspace.code}/moviments${transactionFiltersToQuery(filters)}`);

  return fragment(
    c,
    await withOob(
      Table({
        code: workspace.code,
        page: paged,
        groups,
        filters,
        canEdit: true,
        knownTags,
      }),
      ReviewCounter(toReview, true),
      toast(
        `S'ha posat la categoria a ${applied} ${applied === 1 ? "moviment" : "moviments"}`,
        "success",
      ),
    ),
  );
});

/**
 * Bulk-tags the selected transactions.
 *
 * Same guarantee as the bulk category: all or nothing, and only ids from the
 * workspace.
 */
transactionsRoutes.post("/bloc/etiquetes", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const body = await c.req.parseBody({ all: true });
  const parsed = bulkTagSchema.safeParse(body);

  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message === "No hi ha cap moviment triat"
        ? "No hi ha cap moviment triat"
        : "L'etiqueta no es valida";
    return toastOnly(c, message, 422);
  }

  try {
    await addTagBulk(parsed.data.transaction, workspace.id, parsed.data.etiqueta_bloc);
  } catch (err) {
    if (err instanceof NotFoundError) return toastOnly(c, "No s'ha trobat", 404);
    throw err;
  }

  const { page: paged, filters, groups, knownTags } = await data(workspace.id, filtersQuery(c));
  pushUrl(c, `/e/${workspace.code}/moviments${transactionFiltersToQuery(filters)}`);

  return fragment(
    c,
    await withOob(
      Table({
        code: workspace.code,
        page: paged,
        groups,
        filters,
        canEdit: true,
        knownTags,
      }),
      toast(
        `S'ha posat l'etiqueta a ${parsed.data.transaction.length} ${
          parsed.data.transaction.length === 1 ? "moviment" : "moviments"
        }`,
        "success",
      ),
    ),
  );
});

/** Adds a tag to a transaction from the row. */
transactionsRoutes.post("/:id/etiquetes", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  // Make sure the transaction belongs to the workspace before validating the body.
  await transactionInWorkspace(id, workspace.id);
  const parsed = tagAddRowSchema.safeParse(await c.req.parseBody());

  if (!parsed.success) {
    const [groups, knownTags, transaction] = await Promise.all([
      categoryOptions(workspace.id),
      workspaceTags(workspace.id),
      transactionInWorkspace(id, workspace.id),
    ]);
    return fragment(
      c,
      await withOob(
        Row({ code: workspace.code, transaction, groups, canEdit: true, knownTags }),
        toast(parsed.error.issues[0]?.message ?? "L'etiqueta no es valida"),
      ),
      422,
    );
  }

  await addTag(id, workspace.id, parsed.data.nova_etiqueta);
  return rowResponse(c, workspace.id, workspace.code, id);
});

/** Removes a tag from a transaction. */
transactionsRoutes.post("/:id/etiquetes/treure", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  const parsed = tagMutationSchema.safeParse(await c.req.parseBody());

  if (!parsed.success) {
    return toastOnly(c, "L'etiqueta no es valida", 422);
  }

  await removeTag(id, workspace.id, parsed.data.etiqueta);
  return rowResponse(c, workspace.id, workspace.code, id);
});

// --- Review tray -------------------------------------------------------------

transactionsRoutes.get("/revisio", async (c) => {
  const workspace = currentWorkspace(c);
  return moved(c, `/e/${workspace.code}/moviments?vista=revisar`);
});

/** Accept one comerç: the rule, its pending moviments, and maybe other espais. */
transactionsRoutes.post("/revisio/accepta", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const parsed = acceptReviewSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) return toastOnly(c, "Tria una categoria per confirmar-lo", 422);

  const outcome = await acceptReview({
    ledgerId: workspace.id,
    userId: currentUser(c).id,
    key: parsed.data.clau,
    categoryId: parsed.data.category_id,
    remember: parsed.data.recorda_comerc,
    displayName: parsed.data.nom_comerc,
    alsoOthers: parsed.data.tambe,
  });
  const note = skipSentence(outcome.skipped);
  return reviewFragment(
    c,
    parsed.data.fets + outcome.groups,
    toast(note === "" ? "Acceptat" : `Acceptat. ${note}`, "success"),
    undefined,
    parsed.data.seguent,
  );
});

/** Accept every proposal. Rows without one stay. Desfés lasts about six seconds. */
transactionsRoutes.post("/revisio/accepta-propostes", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const parsed = acceptProposalsSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) return toastOnly(c, "No s'ha pogut acceptar", 422);

  const outcome = await acceptProposals(workspace.id, currentUser(c).id);
  if (outcome.groups === 0 || outcome.undoToken === null) {
    return reviewFragment(
      c,
      parsed.data.fets,
      toast("No hi ha cap proposta per acceptar", "info"),
    );
  }
  const n = outcome.groups;
  const message =
    n === 1 ? "S'ha acceptat 1 proposta" : `S'han acceptat ${String(n)} propostes`;
  return reviewFragment(
    c,
    parsed.data.fets + n,
    UndoToast({
      code: workspace.code,
      message,
      token: outcome.undoToken,
      fets: parsed.data.fets + n,
    }),
  );
});

transactionsRoutes.post("/revisio/desfes", requireEditor, async (c) => {
  const parsed = undoReviewSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) return toastOnly(c, "No es pot desfer aquesta acció", 422);
  const outcome = await undoReview(
    parsed.data.testimoni,
    currentUser(c).id,
    currentWorkspace(c).id,
  );
  const fets = Math.max(0, parsed.data.fets - outcome.groups);
  return reviewFragment(c, fets, toast("S'ha desfet", "success"));
});

function readFets(raw: string | undefined): number {
  if (raw === undefined || !/^\d+$/.test(raw)) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) ? n : 0;
}

function otherEspais(
  mine: Awaited<ReturnType<typeof myWorkspaces>>,
  ledgerId: number,
): string[] {
  return mine
    .filter((workspace) => workspace.id !== ledgerId && roleAtLeast(workspace.role, "editor"))
    .map((workspace) => workspace.name);
}

/** The queue, the counter and a notice. The address bar keeps `?vista=revisar`. */
async function reviewFragment(
  c: Parameters<typeof fragment>[0],
  fets: number,
  notice: Html,
  extra?: Html,
  focusKey = "",
) {
  const workspace = currentWorkspace(c);
  const [board, mine, toReview] = await Promise.all([
    loadReview(workspace.id),
    myWorkspaces(currentUser(c).id),
    countToReview(workspace.id),
  ]);
  pushUrl(c, reviewUrl(workspace.code, fets));
  return fragment(
    c,
    await withOob(
      ReviewRegion({
        code: workspace.code,
        espai: workspace.name,
        groups: board.groups,
        fets,
        canEdit: true,
        others: otherEspais(mine, workspace.id),
        focusKey,
      }),
      ReviewCounter(toReview, true),
      notice,
      ...(extra ? [extra] : []),
    ),
  );
}

/** Creates a leaf under a parent and applies it, in the menu's one step. */
transactionsRoutes.post("/menu/crea", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const parsed = createAndApplySchema.safeParse(await c.req.parseBody());
  if (!parsed.success) return toastOnly(c, "Cal un nom i un lloc on posar-la", 422);

  const parent = await categoryInWorkspace(parsed.data.pare, workspace.id);
  if (parent.parentId !== null) {
    return toastOnly(c, "Només s'admeten dos nivells de categories", 422);
  }
  if (parent.kind === "transfer") {
    return toastOnly(c, "No es pot crear dins dels traspassos", 422);
  }

  const created = await createCategory(workspace.id, {
    name: parsed.data.nom,
    kind: parent.kind,
    parentId: parent.id,
    color: parent.color,
    icon: "",
  });
  const menu = CategoryMenu({ ...(await loadCategoryMenu(workspace.id)), oob: true });

  if (parsed.data.origen === "revisio") {
    const outcome = await acceptReview({
      ledgerId: workspace.id,
      userId: currentUser(c).id,
      key: parsed.data.clau,
      categoryId: created.id,
      remember: parsed.data.recorda_comerc,
      displayName: parsed.data.nom_comerc,
      alsoOthers: parsed.data.tambe,
    });
    const note = skipSentence(outcome.skipped);
    return reviewFragment(
      c,
      parsed.data.fets + outcome.groups,
      toast(note === "" ? "Creat i aplicat" : `Creat i aplicat. ${note}`, "success"),
      menu,
      parsed.data.seguent,
    );
  }

  const id = parsed.data.moviment ?? 0;
  const row = await transactionRow(id, workspace.id);
  const { alsoApplied } = await categorizeTransaction(id, row, created.id, {
    rememberMerchant: parsed.data.recorda_comerc,
  });
  if (alsoApplied > 0) c.header("HX-Refresh", "true");
  return rowResponse(
    c,
    workspace.id,
    workspace.code,
    id,
    { text: "Creat i aplicat", to: "success" },
    menu,
  );
});
