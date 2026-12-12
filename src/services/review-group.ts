/**
 * The review queue as one row per comerç.
 *
 * Pure: the database load lives in `review.ts`. A masked moviment is its own
 * row, and so is a moviment with no comerç. Two pending moviments of the same
 * comerç never become two rows.
 */

import type { CategoryKind, CategorySource } from "../db/schema/index.ts";
import { shortDate } from "../lib/format.ts";
import { sum, toMoneyString } from "../lib/money.ts";

export interface CatalogCategory {
  id: number;
  name: string;
  parentId: number | null;
  parentName: string | null;
  kind: CategoryKind;
  color: string;
}

/** One pending moviment, already masked. No bank text when `isMasked`. */
export interface ReviewMovementInput {
  id: number;
  bookingDate: string;
  amount: string;
  description: string;
  descriptionHint: string | null;
  last4: string | null;
  merchantId: number | null;
  merchantName: string | null;
  normalizedName: string | null;
  isMasked: boolean;
  categoryId: number | null;
  categorySource: CategorySource;
}

export interface ReviewMovement {
  id: number;
  bookingDate: string;
  amount: string;
  last4: string | null;
}

export interface ReviewGroup {
  /** `m-{merchantId}` or `t-{transactionId}`. */
  key: string;
  merchantId: number | null;
  normalizedName: string | null;
  displayName: string;
  masked: boolean;
  /** A rename writes `merchants.display_name`. Masked rows and rows with no comerç cannot. */
  canRename: boolean;
  /** The other-espai checkbox. Same limit as a rename: there is no comerç to copy. */
  canShare: boolean;
  movements: ReviewMovement[];
  /** Bank text, only when it is not the clean name. Never set when masked. */
  caption: string | null;
  /** Sum of the pending amounts, as a money string. */
  amount: string;
  proposal: CatalogCategory | null;
  alternatives: CatalogCategory[];
}

/** "7 moviments de 6 comerços esperen categoria". The verb follows the comerços. */
export function reviewAnswer(movements: number, merchants: number): string {
  const mov = movements === 1 ? "1 moviment" : `${String(movements)} moviments`;
  const mer = merchants === 1 ? "1 comerç espera" : `${String(merchants)} comerços esperen`;
  return `${mov} de ${mer} categoria`;
}

/** "{fets} de {fets + que queden} comerços". */
export function progressLabel(done: number, remaining: number): string {
  const total = done + remaining;
  const word = total === 1 ? "comerç" : "comerços";
  return `${String(done)} de ${String(total)} ${word}`;
}

export function progressPercent(done: number, remaining: number): number {
  const total = done + remaining;
  if (total <= 0) return 0;
  return Math.round((done / total) * 100);
}

/** "S'aplica als 2 moviments pendents i a tots els que arribin d'aquest comerç a Pardals." */
export function willApply(count: number, espai: string): string {
  const pendents = count === 1 ? "1 moviment pendent" : `${String(count)} moviments pendents`;
  const head = count === 1 ? "S'aplica a" : "S'aplica als";
  return `${head} ${pendents} i a tots els que arribin d'aquest comerç a ${espai}.`;
}

/** The same sentence once the other espais are ticked. */
export function willApplyAlso(count: number, espai: string, others: string[]): string {
  if (others.length === 0) return willApply(count, espai);
  const last = others[others.length - 1] ?? "";
  const rest = others.slice(0, -1).join(", ");
  const names = rest === "" ? last : `${rest} i ${last}`;
  const pendents =
    count === 1 ? "al moviment pendent" : `als ${String(count)} moviments pendents`;
  return `S'aplica ${pendents} de ${espai}, als pendents de ${names} i a tots els que arribin d'aquest comerç.`;
}

/** "Aplica-ho també a Personal i Calella". Empty when there is nowhere to apply it. */
export function alsoLabel(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `Aplica-ho també a ${names[0]}`;
  const last = names[names.length - 1] ?? "";
  const rest = names.slice(0, -1).join(", ");
  return `Aplica-ho també a ${rest} i ${last}`;
}

/** "Calella no té aquesta categoria." */
export function skipSentence(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} no té aquesta categoria.`;
  const last = names[names.length - 1] ?? "";
  const rest = names.slice(0, -1).join(", ");
  return `${rest} i ${last} no tenen aquesta categoria.`;
}

/**
 * "16–28 nov." when the month matches, otherwise "28 nov. – 2 des.".
 * One day stays "26 nov.".
 */
export function reviewDateSpan(dates: readonly string[]): string {
  if (dates.length === 0) return "";
  const sorted = dates.toSorted();
  const from = shortDate(sorted[0] ?? "");
  const to = shortDate(sorted[sorted.length - 1] ?? "");
  if (from === to) return from;
  const fromParts = from.split(" ");
  const toParts = to.split(" ");
  if (fromParts.length === 2 && toParts.length === 2 && fromParts[1] === toParts[1]) {
    return `${fromParts[0]}–${toParts[0]} ${fromParts[1]}`;
  }
  return `${from} – ${to}`;
}

/** Leaves: a category nobody else points at as a parent. */
export function leavesOf(all: readonly CatalogCategory[]): CatalogCategory[] {
  const parents = new Set(all.map((c) => c.parentId).filter((id): id is number => id !== null));
  return all.filter((c) => !parents.has(c.id));
}

/**
 * Two alternatives for a proposal.
 *
 * Recent leaves of the same kind first (a person already chose them), then
 * sibling leaves under the proposal's parent. The proposal itself is never
 * one of them. Without a parent, the fill is other leaves of the same kind.
 */
export function pickAlternatives(
  proposal: CatalogCategory,
  recents: readonly CatalogCategory[],
  all: readonly CatalogCategory[],
  limit = 2,
): CatalogCategory[] {
  const leafIds = new Set(leavesOf(all).map((c) => c.id));
  const chosen: CatalogCategory[] = [];
  const take = (category: CatalogCategory) => {
    if (chosen.length >= limit) return;
    if (category.id === proposal.id) return;
    if (category.kind !== proposal.kind) return;
    if (!leafIds.has(category.id)) return;
    if (chosen.some((c) => c.id === category.id)) return;
    chosen.push(category);
  };

  for (const category of recents) take(category);

  const siblings = all.filter((category) =>
    proposal.parentId !== null
      ? category.parentId === proposal.parentId
      : leafIds.has(category.id) && category.kind === proposal.kind,
  );
  for (const category of siblings) take(category);
  return chosen;
}

/** Up to `limit` recent leaves, for the menu's 1–3. */
export function recentLeaves(
  recents: readonly CatalogCategory[],
  all: readonly CatalogCategory[],
  limit = 6,
): CatalogCategory[] {
  const leafIds = new Set(leavesOf(all).map((c) => c.id));
  const out: CatalogCategory[] = [];
  for (const category of recents) {
    if (out.length >= limit) break;
    if (!leafIds.has(category.id)) continue;
    if (out.some((c) => c.id === category.id)) continue;
    out.push(category);
  }
  return out;
}

function byId(catalog: readonly CatalogCategory[]): Map<number, CatalogCategory> {
  return new Map(catalog.map((c) => [c.id, c]));
}

function bankText(row: ReviewMovementInput): string {
  const hint = row.descriptionHint?.trim() ?? "";
  if (hint !== "") return hint;
  return row.description.trim();
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("ca") === b.trim().toLocaleLowerCase("ca");
}

/**
 * Groups pending moviments.
 *
 * A proposal is a category already written on a pending row that no person
 * chose: nothing computes one here.
 * `recentIds` is most-recently-chosen category ids, newest first.
 * Rows should be any order; the groups come out newest booking first.
 */
export function groupReview(
  rows: readonly ReviewMovementInput[],
  catalog: readonly CatalogCategory[],
  recentIds: readonly number[],
): ReviewGroup[] {
  const catalogById = byId(catalog);
  const recents = recentIds
    .map((id) => catalogById.get(id))
    .filter((c): c is CatalogCategory => c !== undefined);

  const sorted = rows.toSorted((a, b) => {
    if (a.bookingDate !== b.bookingDate) return a.bookingDate < b.bookingDate ? 1 : -1;
    return b.id - a.id;
  });

  const groups = new Map<string, ReviewMovementInput[]>();
  for (const row of sorted) {
    const key =
      row.isMasked || row.merchantId === null
        ? `t-${String(row.id)}`
        : `m-${String(row.merchantId)}`;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  const out: ReviewGroup[] = [];
  for (const [key, list] of groups) {
    const first = list[0];
    if (!first) continue;
    const masked = first.isMasked;
    const merchantId = masked ? null : first.merchantId;
    const displayName = masked ? first.description : (first.merchantName ?? first.description);
    const caption = masked
      ? null
      : (list.map(bankText).find((text) => text !== "" && !sameName(text, displayName)) ??
        null);

    const proposal = masked ? null : storedProposal(list, catalogById);

    out.push({
      key,
      merchantId,
      normalizedName: masked ? null : first.normalizedName,
      displayName,
      masked,
      canRename: !masked && merchantId !== null,
      canShare: !masked && merchantId !== null && first.normalizedName !== null,
      movements: list.map((row) => ({
        id: row.id,
        bookingDate: row.bookingDate,
        amount: row.amount,
        last4: row.last4,
      })),
      caption,
      amount: toMoneyString(sum(list.map((row) => row.amount))),
      proposal,
      alternatives: proposal ? pickAlternatives(proposal, recents, catalog) : [],
    });
  }
  return out;
}

function storedProposal(
  rows: readonly ReviewMovementInput[],
  catalogById: Map<number, CatalogCategory>,
): CatalogCategory | null {
  for (const row of rows) {
    if (row.categorySource === "user" || row.categoryId === null) continue;
    const found = catalogById.get(row.categoryId);
    if (found) return found;
  }
  return null;
}
