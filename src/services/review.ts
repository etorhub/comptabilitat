/**
 * Accepting a comerç from Per revisar.
 *
 * One decision covers the pending moviments of that comerç and, when asked,
 * the rule for the ones that arrive later. A moviment a person already
 * categorised (`category_source = user`) keeps its category. The model's
 * proposal is not that: it is already written on the row, and accepting a
 * different category has to be able to replace it.
 *
 * Other espais only change when the checkbox is ticked, and only where the
 * category slug already exists. A missing comerç there is created so the next
 * import follows the rule. A missing category is skipped and named.
 */

import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import { db, type Transactor } from "../db/client.ts";
import {
  categories,
  ledgers,
  llmSuggestions,
  merchants,
  roleAtLeast,
  transactions,
  userLedgerPermissions,
  type CategorySource,
} from "../db/schema/index.ts";
import { AppError, ConflictError, NotFoundError } from "../lib/http.ts";
import { listCategories } from "./categories.ts";
import { HUMAN_DECISION } from "./categorization.ts";
import { refreshReportingDatesWhere } from "./reporting-date.ts";
import {
  groupReview,
  recentLeaves,
  type CatalogCategory,
  type ReviewGroup,
  type ReviewMovementInput,
} from "./review-group.ts";
import {
  openUndo,
  sealUndo,
  type MerchantSnap,
  type SuggestionSnap,
  type TransactionSnap,
  type UndoBody,
} from "./review-undo.ts";
import { pendingForReview } from "./transactions.ts";

export interface ReviewBoard {
  groups: ReviewGroup[];
  catalog: CatalogCategory[];
  /** Recent leaves, newest first, for the menu's 1–3. */
  recents: CatalogCategory[];
}

export interface AcceptInput {
  ledgerId: number;
  userId: number;
  key: string;
  categoryId: number;
  /** Save the comerç → category rule. Pending moviments are categorised either way. */
  remember: boolean;
  /** Empty means "leave the name". Only `display_name` changes. */
  displayName: string;
  /** Apply the same rule in every other espai this person can edit. */
  alsoOthers: boolean;
}

export interface AcceptOutcome {
  /** Espais that do not have this category slug. */
  skipped: string[];
  /** Queue rows removed. Zero when there was nothing to accept. */
  groups: number;
  /** Present when `groups > 0`. Bulk accept is what shows Desfés. */
  undoToken: string | null;
}

interface PendingRow {
  id: number;
  merchantId: number | null;
  categoryId: number | null;
  categorySource: CategorySource;
  categoryConfidence: number | null;
  needsReview: boolean;
  updatedAt: Date;
  displayDescription: string | null;
}

interface MerchantRow {
  id: number;
  ledgerId: number;
  normalizedName: string;
  displayName: string;
  defaultCategoryId: number | null;
  categorySource: CategorySource;
  isConfirmed: boolean;
  updatedAt: Date;
}

interface ApplyState {
  merchants: MerchantSnap[];
  transactions: TransactionSnap[];
  suggestions: SuggestionSnap[];
}

const merchantColumns = {
  id: merchants.id,
  ledgerId: merchants.ledgerId,
  normalizedName: merchants.normalizedName,
  displayName: merchants.displayName,
  defaultCategoryId: merchants.defaultCategoryId,
  categorySource: merchants.categorySource,
  isConfirmed: merchants.isConfirmed,
  updatedAt: merchants.updatedAt,
};

const pendingColumns = {
  id: transactions.id,
  merchantId: transactions.merchantId,
  categoryId: transactions.categoryId,
  categorySource: transactions.categorySource,
  categoryConfidence: transactions.categoryConfidence,
  needsReview: transactions.needsReview,
  updatedAt: transactions.updatedAt,
  displayDescription: transactions.displayDescription,
};

/** The tree and the recent leaves the category menu draws. */
export async function loadCategoryMenu(
  ledgerId: number,
): Promise<{ catalog: CatalogCategory[]; recents: CatalogCategory[] }> {
  const [catalog, recentIds] = await Promise.all([
    catalogOf(ledgerId),
    recentCategoryIds(ledgerId),
  ]);
  return {
    catalog,
    recents: recentLeaves(
      recentIds
        .map((id) => catalog.find((category) => category.id === id))
        .filter((category): category is CatalogCategory => category !== undefined),
      catalog,
    ),
  };
}

export async function loadReview(ledgerId: number): Promise<ReviewBoard> {
  const [pending, menu, suggestions] = await Promise.all([
    pendingForReview(ledgerId),
    loadCategoryMenu(ledgerId),
    suggestionMap(ledgerId),
  ]);
  const catalog = menu.catalog;

  const rows: ReviewMovementInput[] = pending.map((row) => ({
    id: row.id,
    bookingDate: row.bookingDate,
    amount: row.amount,
    description: row.description,
    descriptionHint: row.descriptionHint,
    last4: row.last4,
    merchantId: row.isMasked ? null : row.merchantId,
    merchantName: row.isMasked ? null : row.merchantName,
    normalizedName: row.isMasked ? null : row.normalizedName,
    isMasked: row.isMasked,
    categoryId: row.categoryId,
    categorySource: row.categorySource,
  }));

  return {
    groups: groupReview(
      rows,
      suggestions,
      catalog,
      menu.recents.map((category) => category.id),
    ),
    catalog,
    recents: menu.recents,
  };
}

export async function acceptReview(input: AcceptInput): Promise<AcceptOutcome> {
  return db.transaction(async (tx) => {
    const category = await categoryIn(tx, input.categoryId, input.ledgerId);
    const state: ApplyState = { merchants: [], transactions: [], suggestions: [] };
    const skipped = await applyGroup(tx, input, category, state);
    if (state.transactions.length === 0) {
      throw new NotFoundError("Aquest comerç no és a la cua");
    }
    return { skipped, groups: 1, undoToken: sealUndo({ groups: 1, ...state }) };
  });
}

/** Accepts every row that has a proposal, and none that do not. */
export async function acceptProposals(
  ledgerId: number,
  userId: number,
): Promise<AcceptOutcome> {
  const board = await loadReview(ledgerId);
  const withProposal = board.groups.filter((group) => group.proposal !== null);
  if (withProposal.length === 0) return { skipped: [], groups: 0, undoToken: null };

  return db.transaction(async (tx) => {
    const state: ApplyState = { merchants: [], transactions: [], suggestions: [] };
    let groups = 0;
    for (const group of withProposal) {
      const proposal = group.proposal;
      if (!proposal) continue;
      const before = state.transactions.length;
      await applyGroup(
        tx,
        {
          ledgerId,
          userId,
          key: group.key,
          categoryId: proposal.id,
          remember: true,
          displayName: "",
          alsoOthers: false,
        },
        await categoryIn(tx, proposal.id, ledgerId),
        state,
      );
      if (state.transactions.length > before) groups += 1;
    }
    if (groups === 0) return { skipped: [], groups: 0, undoToken: null };
    return { skipped: [], groups, undoToken: sealUndo({ groups, ...state }) };
  });
}

export async function undoReview(token: string): Promise<{ groups: number }> {
  const opened = openUndo(token);
  if (!opened.ok) {
    throw new AppError(
      opened.reason === "expired"
        ? "El termini per desfer ha passat"
        : "No es pot desfer aquesta acció",
      422,
    );
  }
  await db.transaction(async (tx) => {
    await restore(tx, opened.body);
  });
  return { groups: opened.body.groups };
}

async function applyGroup(
  tx: Transactor,
  input: AcceptInput,
  category: { id: number; slug: string },
  state: ApplyState,
): Promise<string[]> {
  const parsed = parseKey(input.key);
  const pending = await pendingRows(tx, input.ledgerId, parsed);
  if (pending.length === 0) return [];

  const merchant = parsed.kind === "m" ? await merchantIn(tx, parsed.id, input.ledgerId) : null;
  const name = input.displayName.trim();
  if (merchant && input.remember) {
    state.merchants.push(await writeRule(tx, merchant, category.id, name !== "" ? name : null));
  } else if (merchant && name !== "" && name !== merchant.displayName) {
    state.merchants.push(await writeRule(tx, merchant, null, name));
  }

  state.transactions.push(...(await categorise(tx, pending, category.id)));
  if (merchant) {
    const closed = await closeSuggestion(tx, merchant.id, category.id);
    if (closed) state.suggestions.push(closed);
  }

  if (!input.alsoOthers || !merchant || !input.remember) return [];
  return shareRule(tx, input.userId, input.ledgerId, merchant, name, category, state);
}

async function shareRule(
  tx: Transactor,
  userId: number,
  ledgerId: number,
  merchant: MerchantRow,
  name: string,
  category: { id: number; slug: string },
  state: ApplyState,
): Promise<string[]> {
  const others = await tx
    .select({ id: ledgers.id, name: ledgers.name, role: userLedgerPermissions.role })
    .from(ledgers)
    .innerJoin(
      userLedgerPermissions,
      and(
        eq(userLedgerPermissions.ledgerId, ledgers.id),
        eq(userLedgerPermissions.userId, userId),
      ),
    )
    .where(eq(ledgers.isActive, true));

  const skipped: string[] = [];
  const display = name !== "" ? name : merchant.displayName;
  for (const other of others) {
    if (other.id === ledgerId) continue;
    if (!roleAtLeast(other.role, "editor")) continue;
    const [there] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.ledgerId, other.id), eq(categories.slug, category.slug)))
      .limit(1);
    if (!there) {
      skipped.push(other.name);
      continue;
    }
    const target = await ensureMerchant(tx, other.id, merchant.normalizedName, display);
    state.merchants.push(await writeRule(tx, target.merchant, there.id, null, target.created));
    const rows = await tx
      .select(pendingColumns)
      .from(transactions)
      .where(
        and(
          eq(transactions.ledgerId, other.id),
          eq(transactions.merchantId, target.merchant.id),
          eq(transactions.needsReview, true),
        ),
      );
    const visible = rows.filter((row) => !isMasked(row.displayDescription));
    state.transactions.push(...(await categorise(tx, visible, there.id)));
    const closed = await closeSuggestion(tx, target.merchant.id, there.id);
    if (closed) state.suggestions.push(closed);
  }
  return skipped;
}

async function ensureMerchant(
  tx: Transactor,
  ledgerId: number,
  normalizedName: string,
  displayName: string,
): Promise<{ merchant: MerchantRow; created: boolean }> {
  const [existing] = await tx
    .select(merchantColumns)
    .from(merchants)
    .where(and(eq(merchants.ledgerId, ledgerId), eq(merchants.normalizedName, normalizedName)))
    .limit(1);
  if (existing) return { merchant: existing, created: false };

  const [created] = await tx
    .insert(merchants)
    .values({
      ledgerId,
      normalizedName: normalizedName.slice(0, 200),
      displayName: displayName.slice(0, 200),
      defaultCategoryId: null,
      categorySource: "none",
      isConfirmed: false,
      transactionCount: 0,
      lastSeenAt: null,
    })
    .returning(merchantColumns);
  if (!created) throw new AppError("No s'ha pogut desar el comerç", 500);
  return { merchant: created, created: true };
}

/**
 * Writes the rule, a rename, or both.
 *
 * `categoryId === null` only renames. `created` means this action inserted the
 * comerç: undo deletes it instead of restoring the blank row the insert left.
 * The timestamp stored is the one read back after the write.
 */
async function writeRule(
  tx: Transactor,
  merchant: MerchantRow,
  categoryId: number | null,
  displayName: string | null,
  created = false,
): Promise<MerchantSnap> {
  const previous = {
    defaultCategoryId: merchant.defaultCategoryId,
    categorySource: merchant.categorySource,
    isConfirmed: merchant.isConfirmed,
    displayName: merchant.displayName,
  };
  await tx
    .update(merchants)
    .set({
      ...(categoryId !== null
        ? { defaultCategoryId: categoryId, categorySource: "user" as const, isConfirmed: true }
        : {}),
      ...(displayName !== null && displayName !== merchant.displayName
        ? { displayName: displayName.slice(0, 200) }
        : {}),
    })
    .where(eq(merchants.id, merchant.id));

  const [after] = await tx
    .select({ updatedAt: merchants.updatedAt })
    .from(merchants)
    .where(eq(merchants.id, merchant.id))
    .limit(1);
  if (!after) throw new NotFoundError("Aquest comerç no és a la cua");
  return {
    id: merchant.id,
    created,
    writtenAt: after.updatedAt.getTime(),
    previous: created ? null : previous,
  };
}

async function categorise(
  tx: Transactor,
  rows: PendingRow[],
  categoryId: number,
): Promise<TransactionSnap[]> {
  if (rows.length === 0) return [];
  const snaps: TransactionSnap[] = rows.map((row) => ({
    id: row.id,
    writtenAt: 0,
    previous: {
      categoryId: row.categoryId,
      categorySource: row.categorySource,
      categoryConfidence: row.categoryConfidence,
      needsReview: row.needsReview,
    },
  }));

  const locked = rows.filter((row) => row.categorySource === "user").map((row) => row.id);
  const open = rows.filter((row) => row.categorySource !== "user").map((row) => row.id);
  if (locked.length > 0) {
    await tx
      .update(transactions)
      .set({ needsReview: false })
      .where(inArray(transactions.id, locked));
  }
  if (open.length > 0) {
    await tx
      .update(transactions)
      .set({ categoryId, ...HUMAN_DECISION })
      .where(inArray(transactions.id, open));
  }

  const ids = rows.map((row) => row.id);
  await refreshReportingDatesWhere(inArray(transactions.id, ids), tx);
  const after = await tx
    .select({ id: transactions.id, updatedAt: transactions.updatedAt })
    .from(transactions)
    .where(inArray(transactions.id, ids));
  const times = new Map(after.map((row) => [row.id, row.updatedAt.getTime()]));
  for (const snap of snaps) snap.writtenAt = times.get(snap.id) ?? snap.writtenAt;
  return snaps;
}

async function closeSuggestion(
  tx: Transactor,
  merchantId: number,
  categoryId: number,
): Promise<SuggestionSnap | null> {
  const [proposal] = await tx
    .select({
      id: llmSuggestions.id,
      suggestedCategoryId: llmSuggestions.suggestedCategoryId,
      accepted: llmSuggestions.accepted,
      reviewedAt: llmSuggestions.reviewedAt,
    })
    .from(llmSuggestions)
    .where(and(eq(llmSuggestions.merchantId, merchantId), isNull(llmSuggestions.accepted)))
    .orderBy(desc(llmSuggestions.createdAt))
    .limit(1);
  if (!proposal) return null;

  const accepted = proposal.suggestedCategoryId === categoryId;
  await tx
    .update(llmSuggestions)
    .set({ accepted, reviewedAt: new Date() })
    .where(eq(llmSuggestions.id, proposal.id));
  const [after] = await tx
    .select({ reviewedAt: llmSuggestions.reviewedAt })
    .from(llmSuggestions)
    .where(eq(llmSuggestions.id, proposal.id))
    .limit(1);

  return {
    id: proposal.id,
    writtenAccepted: accepted,
    writtenReviewedAt: after?.reviewedAt ? after.reviewedAt.getTime() : 0,
    previousAccepted: proposal.accepted,
    previousReviewedAt: proposal.reviewedAt ? proposal.reviewedAt.getTime() : null,
  };
}

async function restore(tx: Transactor, body: UndoBody): Promise<void> {
  for (const snap of body.merchants) {
    const [row] = await tx
      .select({ id: merchants.id, updatedAt: merchants.updatedAt })
      .from(merchants)
      .where(eq(merchants.id, snap.id))
      .limit(1);
    if (!row || row.updatedAt.getTime() !== snap.writtenAt)
      throw new ConflictError("Ja ha canviat");
    if (snap.created) {
      const [used] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.merchantId, snap.id))
        .limit(1);
      if (used) throw new ConflictError("Ja ha canviat");
      await tx.delete(merchants).where(eq(merchants.id, snap.id));
      continue;
    }
    if (!snap.previous) throw new ConflictError("Ja ha canviat");
    await tx
      .update(merchants)
      .set({
        defaultCategoryId: snap.previous.defaultCategoryId,
        categorySource: snap.previous.categorySource,
        isConfirmed: snap.previous.isConfirmed,
        displayName: snap.previous.displayName,
      })
      .where(eq(merchants.id, snap.id));
  }

  const ids = body.transactions.map((snap) => snap.id);
  if (ids.length > 0) {
    const current = await tx
      .select({ id: transactions.id, updatedAt: transactions.updatedAt })
      .from(transactions)
      .where(inArray(transactions.id, ids));
    const times = new Map(current.map((row) => [row.id, row.updatedAt.getTime()]));
    for (const snap of body.transactions) {
      if (times.get(snap.id) !== snap.writtenAt) throw new ConflictError("Ja ha canviat");
      await tx
        .update(transactions)
        .set({
          categoryId: snap.previous.categoryId,
          categorySource: snap.previous.categorySource,
          categoryConfidence: snap.previous.categoryConfidence,
          needsReview: snap.previous.needsReview,
        })
        .where(eq(transactions.id, snap.id));
    }
    await refreshReportingDatesWhere(inArray(transactions.id, ids), tx);
  }

  for (const snap of body.suggestions) {
    const [row] = await tx
      .select({ accepted: llmSuggestions.accepted, reviewedAt: llmSuggestions.reviewedAt })
      .from(llmSuggestions)
      .where(eq(llmSuggestions.id, snap.id))
      .limit(1);
    const reviewed = row?.reviewedAt ? row.reviewedAt.getTime() : null;
    if (!row || row.accepted !== snap.writtenAccepted || reviewed !== snap.writtenReviewedAt) {
      throw new ConflictError("Ja ha canviat");
    }
    await tx
      .update(llmSuggestions)
      .set({
        accepted: snap.previousAccepted,
        reviewedAt: snap.previousReviewedAt === null ? null : new Date(snap.previousReviewedAt),
      })
      .where(eq(llmSuggestions.id, snap.id));
  }
}

function parseKey(key: string): { kind: "m" | "t"; id: number } {
  const match = /^([mt])-(\d+)$/.exec(key);
  if (!match) throw new NotFoundError("Aquest comerç no és a la cua");
  const id = Number.parseInt(match[2] ?? "", 10);
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new NotFoundError("Aquest comerç no és a la cua");
  return { kind: match[1] === "m" ? "m" : "t", id };
}

async function pendingRows(
  tx: Transactor,
  ledgerId: number,
  key: { kind: "m" | "t"; id: number },
): Promise<PendingRow[]> {
  const rows = await tx
    .select(pendingColumns)
    .from(transactions)
    .where(
      and(
        eq(transactions.ledgerId, ledgerId),
        eq(transactions.needsReview, true),
        key.kind === "m" ? eq(transactions.merchantId, key.id) : eq(transactions.id, key.id),
      ),
    );
  if (key.kind === "m") return rows.filter((row) => !isMasked(row.displayDescription));
  return rows.filter((row) => isMasked(row.displayDescription) || row.merchantId === null);
}

async function merchantIn(tx: Transactor, id: number, ledgerId: number): Promise<MerchantRow> {
  const [merchant] = await tx
    .select(merchantColumns)
    .from(merchants)
    .where(and(eq(merchants.id, id), eq(merchants.ledgerId, ledgerId)))
    .limit(1);
  if (!merchant) throw new NotFoundError("Aquest comerç no és a la cua");
  return merchant;
}

async function categoryIn(
  tx: Transactor,
  id: number,
  ledgerId: number,
): Promise<{ id: number; slug: string }> {
  const [category] = await tx
    .select({ id: categories.id, slug: categories.slug })
    .from(categories)
    .where(and(eq(categories.id, id), eq(categories.ledgerId, ledgerId)))
    .limit(1);
  if (!category) throw new AppError("La categoria no és d'aquest espai", 422);
  return category;
}

function isMasked(displayDescription: string | null): boolean {
  return displayDescription !== null && displayDescription !== "";
}

async function catalogOf(ledgerId: number): Promise<CatalogCategory[]> {
  const all = await listCategories(ledgerId);
  const names = new Map(all.map((c) => [c.id, c.name]));
  return all.map((c) => ({
    id: c.id,
    name: c.name,
    parentId: c.parentId,
    parentName: c.parentId === null ? null : (names.get(c.parentId) ?? null),
    kind: c.kind,
    color: c.color,
  }));
}

async function recentCategoryIds(ledgerId: number): Promise<number[]> {
  const rows = await db
    .select({
      id: transactions.categoryId,
      at: sql<Date>`max(${transactions.updatedAt})`.as("recent_at"),
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.ledgerId, ledgerId),
        eq(transactions.categorySource, "user"),
        isNotNull(transactions.categoryId),
      ),
    )
    .groupBy(transactions.categoryId)
    .orderBy(desc(sql`max(${transactions.updatedAt})`));
  return rows.map((row) => row.id).filter((id): id is number => id !== null);
}

/** Latest open suggestion that still points at a category, per comerç. */
async function suggestionMap(ledgerId: number): Promise<Map<number, number>> {
  const rows = await db
    .select({
      merchantId: llmSuggestions.merchantId,
      categoryId: llmSuggestions.suggestedCategoryId,
    })
    .from(llmSuggestions)
    .innerJoin(merchants, eq(merchants.id, llmSuggestions.merchantId))
    .where(and(eq(merchants.ledgerId, ledgerId), isNull(llmSuggestions.accepted)))
    .orderBy(llmSuggestions.createdAt);

  const map = new Map<number, number>();
  for (const row of rows) {
    if (row.merchantId === null || row.categoryId === null) continue;
    map.set(row.merchantId, row.categoryId);
  }
  return map;
}
