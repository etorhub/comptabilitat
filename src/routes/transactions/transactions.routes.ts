/**
 * Transaction routes.
 *
 * No response here ever draws a raw row: everything goes through
 * `transactionView()`, which is where the masking is applied.
 */

import { and, eq, ne } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { html } from "hono/html";

import { ReviewCounter } from "../../components/layout.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import { accounts, categories, roleAtLeast, transactions } from "../../db/schema/index.ts";
import {
  AppError,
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
import { oobWrapper } from "../../lib/oob.ts";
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
import { addCover, coversOf, removeCover } from "../../services/covers.ts";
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
import { todayLocal } from "../../lib/time.ts";
import {
  transactionRow,
  listTransactions,
  listTransfers,
  selectionTotal,
  tabCounts,
  merchantOptions,
  merchantRule,
  transactionInWorkspace,
  transferPairOf,
  type TransactionView,
  cardsAvailable,
} from "../../services/transactions.ts";
import {
  Detail,
  DetailPlaceholder,
  ExportLink,
  PeriodLabel,
  type DetailErrors,
  Row,
  SelectionLabel,
  CardFilter,
  CategoryMenu,
  ReviewRegion,
  UndoToast,
  Table,
  TransferDetail,
  Transfers,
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
  noteSchema,
  excludeSchema,
  reportingDateSchema,
  coverSchema,
  uncoverSchema,
  PER_PAGE,
  PERIOD_LIMIT,
  listFilters,
  openMovementSchema,
  tagAddRowSchema,
  type TransactionFilters,
  tagMutationSchema,
  filtersQuery,
  transactionFiltersSchema,
  transactionFiltersToQuery,
} from "./transactions.schema.ts";

export const transactionsRoutes = new Hono();

function currentMonthStart(): string {
  return `${todayLocal().slice(0, 7)}-01`;
}

/** Where each tab starts when the address names no period. */
function countsFor(ledgerId: number) {
  const today = todayLocal();
  return tabCounts(ledgerId, currentMonthStart(), `${today.slice(0, 4)}-01-01`);
}

/** The lists of Transferències, naming only the espais this person can open. */
async function transfersData(c: Context, filters: TransactionFilters) {
  const workspace = currentWorkspace(c);
  return Transfers({
    code: workspace.code,
    espai: workspace.name,
    filters,
    canEdit: roleAtLeast(currentRole(c), "editor"),
    transfers: await listTransfers(workspace.id, await myWorkspaces(currentUser(c).id), {
      ...listFilters(filters, todayLocal()),
      limit: PERIOD_LIMIT,
      offset: 0,
    }),
  });
}

async function data(ledgerId: number, query: Record<string, string | string[]>) {
  const filters = transactionFiltersSchema.parse(query);
  const today = todayLocal();
  const asked = listFilters(filters, today);
  // A period shows every row in it; only all of history is cut into pages.
  const limit = asked.dateFrom === null ? PER_PAGE : PERIOD_LIMIT;
  const [paged, groups, accountList, knownTags, knownCards, merchantList] = await Promise.all([
    listTransactions(ledgerId, { ...asked, limit, offset: filters.pagina * limit }),
    categoryOptions(ledgerId),
    db
      .select({ value: accounts.id, text: accounts.name })
      .from(accounts)
      .where(eq(accounts.ledgerId, ledgerId))
      .orderBy(accounts.name),
    workspaceTags(ledgerId),
    cardsAvailable(ledgerId, filters.compte),
    merchantOptions(ledgerId),
  ]);
  return {
    filters,
    page: paged,
    groups,
    accountList,
    knownTags,
    knownCards,
    merchantList,
  };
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
    const [board, mine, toReview, counts] = await Promise.all([
      loadReview(workspace.id),
      myWorkspaces(currentUser(c).id),
      countToReview(workspace.id),
      countsFor(workspace.id),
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
          counts,
          menu: { catalog: board.catalog, recents: board.recents },
        }),
        { legacy: false },
      ),
    );
  }
  const query = filtersQuery(c);
  const [
    { page: paged, filters, groups, accountList, knownTags, knownCards, merchantList },
    toReview,
    menu,
    counts,
  ] = await Promise.all([
    data(workspace.id, query),
    countToReview(workspace.id),
    loadCategoryMenu(workspace.id),
    countsFor(workspace.id),
  ]);

  const canEdit = roleAtLeast(currentRole(c), "editor");
  return page(
    c,
    await workspacePage(
      c,
      "Moviments",
      TransactionsPage({
        code: workspace.code,
        list: filters.vista
          ? await transfersData(c, filters)
          : Table({ code: workspace.code, page: paged, groups, filters, canEdit }),
        groups,
        accountList,
        merchantList,
        filters,
        knownTags,
        knownCards,
        vista: filters.vista ?? "tots",
        toReview,
        counts,
        openMovement: openMovementSchema.parse(c.req.query("moviment")),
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
  const asked = transactionFiltersSchema.parse(filtersQuery(c));
  if (asked.vista) {
    pushUrl(c, `/e/${workspace.code}/moviments${transactionFiltersToQuery(asked)}`);
    return fragment(
      c,
      await withOob(
        await transfersData(c, asked),
        PeriodLabel({ filters: asked, oob: true }),
        ExportLink({ code: workspace.code, filters: asked, oob: true }),
        html`<div ${oobWrapper("detall")}>${DetailPlaceholder()}</div>` as Html,
      ),
    );
  }
  const {
    page: paged,
    filters,
    groups,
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
      }),
      CardFilter({
        cards: knownCards,
        selected: filters.card,
        oob: true,
      }),
      PeriodLabel({ filters, oob: true }),
      ExportLink({ code: workspace.code, filters, oob: true }),
      html`<div ${oobWrapper("detall")}>${DetailPlaceholder()}</div>` as Html,
    ),
  );
});

/** The label of the bulk bar. Only ids of this workspace are counted. */
transactionsRoutes.get("/fragment/seleccio", async (c) => {
  const workspace = currentWorkspace(c);
  const ids = (c.req.queries("moviment") ?? [])
    .map(Number)
    // The column is a 32-bit integer: anything past it is a database error.
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 2_147_483_647);
  return fragment(c, SelectionLabel(await selectionTotal(workspace.id, ids)));
});

transactionsRoutes.get("/:id/fragment/detall", async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  const transaction = await transactionInWorkspace(id, workspace.id);
  return fragment(
    c,
    await panelOf(
      workspace.id,
      workspace.code,
      transaction,
      roleAtLeast(currentRole(c), "editor"),
    ),
  );
});

transactionsRoutes.get("/:id/fragment/traspas", async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest traspàs no existeix");
  const visible = await myWorkspaces(currentUser(c).id);
  return fragment(
    c,
    TransferDetail({
      code: workspace.code,
      pair: await transferPairOf(id, workspace.id, visible),
    }),
  );
});

/** The panel of a movement, with its rule and what it covers or is covered by. */
async function panelOf(
  ledgerId: number,
  code: string,
  transaction: TransactionView,
  canEdit: boolean,
  errors?: DetailErrors,
): Promise<Html> {
  const [rule, covers] = await Promise.all([
    merchantRule(transaction.id, ledgerId),
    coversOf(ledgerId, transaction, canEdit),
  ]);
  return Detail({ code, transaction, rule, covers, canEdit, errors });
}

// --- Mutations -------------------------------------------------------------

/** Returns the updated row, the review counter, a toast and, if asked, the panel. */
async function rowResponse(
  c: Parameters<typeof fragment>[0],
  workspaceId: number,
  code: string,
  id: number,
  { message, panel = false, extra }: { message?: string; panel?: boolean; extra?: Html } = {},
) {
  const [transaction, toReview] = await Promise.all([
    transactionInWorkspace(id, workspaceId),
    countToReview(workspaceId),
  ]);

  return fragment(
    c,
    await withOob(
      Row({ code, transaction, canEdit: true }),
      ReviewCounter(toReview, true),
      message ? toast(message, "success") : clearToast(),
      ...(panel
        ? [
            // In a `<template>` because the response starts with a `<tr>`: the
            // parser would otherwise read the panel as table content, where a
            // `<form>` is closed the moment it opens and its fields fall out.
            html`<template>
              <div ${oobWrapper("detall")}>
                ${await panelOf(workspaceId, code, transaction, true)}
              </div>
            </template>` as Html,
          ]
        : []),
      ...(extra ? [extra] : []),
    ),
  );
}

/** A refused form of the panel comes back where it was typed, not in the row. */
async function detailRefused(
  c: Parameters<typeof fragment>[0],
  workspaceId: number,
  code: string,
  id: number,
  errors: DetailErrors,
) {
  const transaction = await transactionInWorkspace(id, workspaceId);
  c.header("HX-Retarget", "#detall");
  c.header("HX-Reswap", "innerHTML");
  return fragment(c, await panelOf(workspaceId, code, transaction, true, errors), 422);
}

/** True when the form that posted lives in the panel. */
function fromPanel(body: Record<string, unknown>): boolean {
  return body["detall"] === "1";
}

function typed(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  return typeof value === "string" ? value : "";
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
  const body = await c.req.parseBody();
  const parsed = categorizeSchema.safeParse(body);

  if (!parsed.success) return toastOnly(c, "La categoria no és vàlida", 422);
  if (!(await validCategory(parsed.data.category_id, workspace.id))) {
    return toastOnly(c, "La categoria no és d'aquest espai", 422);
  }

  const row = await transactionRow(id, workspace.id);

  const { alsoApplied } = await categorizeTransaction(id, row, parsed.data.category_id, {
    rememberMerchant: parsed.data.recorda_comerc,
  });
  // Other rows changed too, and only a reload knows the filters they sit under.
  if (alsoApplied > 0) c.header("HX-Refresh", "true");

  return rowResponse(c, workspace.id, workspace.code, id, { panel: fromPanel(body) });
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
  const body = await c.req.parseBody();
  const parsed = maskSchema.safeParse(body);

  if (!parsed.success) {
    return detailRefused(c, workspace.id, workspace.code, id, {
      alias: { value: typed(body, "display_description"), message: "El text és massa llarg" },
    });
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
    message: alias === null ? "El concepte del banc torna a ser visible" : "Concepte amagat",
    panel: fromPanel(body),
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
  const body = await c.req.parseBody();
  const parsed = reportingDateSchema.safeParse(body);

  if (!parsed.success) {
    return detailRefused(c, workspace.id, workspace.code, id, {
      date: { value: typed(body, "data_comptabilitat"), message: "La data no és vàlida" },
    });
  }

  const row = await transactionRow(id, workspace.id);
  await setReportingDate(id, row.bookingDate, parsed.data.data_comptabilitat);

  return rowResponse(c, workspace.id, workspace.code, id, {
    message: "Data dels informes actualitzada",
    panel: fromPanel(body),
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
    return toastOnly(c, "La categoria no és d'aquest espai", 422);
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

  const { page: paged, filters, groups } = await data(workspace.id, filtersQuery(c));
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
      }),
      ReviewCounter(toReview, true),
      html`<div ${oobWrapper("detall")}>${DetailPlaceholder()}</div>` as Html,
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
        : "L'etiqueta no és vàlida";
    return toastOnly(c, message, 422);
  }

  try {
    await addTagBulk(parsed.data.transaction, workspace.id, parsed.data.etiqueta_bloc);
  } catch (err) {
    if (err instanceof NotFoundError) return toastOnly(c, "No s'ha trobat", 404);
    throw err;
  }

  const { page: paged, filters, groups } = await data(workspace.id, filtersQuery(c));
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

/** The person's own note on a movement. */
transactionsRoutes.post("/:id/nota", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  await transactionInWorkspace(id, workspace.id);
  const body = await c.req.parseBody();
  const parsed = noteSchema.safeParse(body);

  if (!parsed.success) {
    return detailRefused(c, workspace.id, workspace.code, id, {
      note: {
        value: typed(body, "nota"),
        message: parsed.error.issues[0]?.message ?? "La nota no és vàlida",
      },
    });
  }

  await db.update(transactions).set({ notes: parsed.data.nota }).where(eq(transactions.id, id));
  return rowResponse(c, workspace.id, workspace.code, id, {
    message: "Nota desada",
    panel: true,
  });
});

/** Leaves a movement out of the reports, or puts it back. */
transactionsRoutes.post("/:id/informes", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  await transactionInWorkspace(id, workspace.id);
  const parsed = excludeSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) return toastOnly(c, "No s'ha pogut desar", 422);

  await db
    .update(transactions)
    .set({ isExcluded: parsed.data.exclou })
    .where(eq(transactions.id, id));
  return rowResponse(c, workspace.id, workspace.code, id, {
    message: parsed.data.exclou ? "Fora dels informes" : "Torna a comptar als informes",
    panel: true,
  });
});

/** Links an expense to the income that pays for it. */
transactionsRoutes.post("/:id/cobertures", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  await transactionInWorkspace(id, workspace.id);
  const body = await c.req.parseBody();
  const refused = (message: string) =>
    detailRefused(c, workspace.id, workspace.code, id, {
      cover: {
        value: typed(body, "import_cobert"),
        income: typed(body, "ingres"),
        message,
      },
    });

  const parsed = coverSchema.safeParse(body);
  if (!parsed.success) {
    const wrongAmount = parsed.error.issues.some((issue) => issue.path[0] === "import_cobert");
    return refused(wrongAmount ? "L'import no és vàlid" : "Tria quins diners la cobreixen");
  }

  const { ingres, import_cobert } = parsed.data;
  try {
    await addCover(workspace.id, id, ingres, import_cobert);
  } catch (err) {
    if (err instanceof AppError && err.status === 422) return refused(err.message);
    throw err;
  }
  return rowResponse(c, workspace.id, workspace.code, id, {
    message: "Lligam desat",
    panel: true,
  });
});

transactionsRoutes.post("/:id/cobertures/treure", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  await transactionInWorkspace(id, workspace.id);
  const parsed = uncoverSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) return toastOnly(c, "No s'ha pogut treure el lligam", 422);

  await removeCover(id, parsed.data.cobertura);
  return rowResponse(c, workspace.id, workspace.code, id, {
    message: "Lligam tret",
    panel: true,
  });
});

/** Adds a tag to a transaction from the row. */
transactionsRoutes.post("/:id/etiquetes", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  // Make sure the transaction belongs to the workspace before validating the body.
  await transactionInWorkspace(id, workspace.id);
  const body = await c.req.parseBody();
  const parsed = tagAddRowSchema.safeParse(body);

  if (!parsed.success) {
    return detailRefused(c, workspace.id, workspace.code, id, {
      tag: {
        value: typed(body, "nova_etiqueta"),
        message: parsed.error.issues[0]?.message ?? "L'etiqueta no és vàlida",
      },
    });
  }

  await addTag(id, workspace.id, parsed.data.nova_etiqueta);
  return rowResponse(c, workspace.id, workspace.code, id, { panel: fromPanel(body) });
});

/** Removes a tag from a transaction. */
transactionsRoutes.post("/:id/etiquetes/treure", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquest moviment no existeix");
  const body = await c.req.parseBody();
  const parsed = tagMutationSchema.safeParse(body);

  if (!parsed.success) {
    return toastOnly(c, "L'etiqueta no és vàlida", 422);
  }

  await removeTag(id, workspace.id, parsed.data.etiqueta);
  return rowResponse(c, workspace.id, workspace.code, id, { panel: fromPanel(body) });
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
  const body = await c.req.parseBody();
  const parsed = createAndApplySchema.safeParse(body);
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
  return rowResponse(c, workspace.id, workspace.code, id, {
    message: "Creat i aplicat",
    panel: fromPanel(body),
    extra: menu,
  });
});
