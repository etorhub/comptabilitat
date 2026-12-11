/**
 * The six-second "Desfés" on a bulk accept.
 *
 * The snapshot travels in the toast, signed with the session secret. There is
 * no table: the token expires, and a later write on any row it names makes
 * the restore refuse. Nothing here touches the database.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import type { CategorySource } from "../db/schema/index.ts";
import { config } from "../lib/config.ts";

export const UNDO_MS = 6000;

export interface MerchantSnap {
  id: number;
  created: boolean;
  /** `updated_at` after this action wrote the row, in epoch ms. */
  writtenAt: number;
  previous: {
    defaultCategoryId: number | null;
    categorySource: CategorySource;
    isConfirmed: boolean;
    displayName: string;
  } | null;
}

export interface TransactionSnap {
  id: number;
  writtenAt: number;
  previous: {
    categoryId: number | null;
    categorySource: CategorySource;
    categoryConfidence: number | null;
    needsReview: boolean;
  };
}

export interface SuggestionSnap {
  id: number;
  writtenAccepted: boolean;
  writtenReviewedAt: number;
  previousAccepted: boolean | null;
  previousReviewedAt: number | null;
}

export interface UndoBody {
  /** How many queue rows this action removed. Progress steps back by this. */
  groups: number;
  merchants: MerchantSnap[];
  transactions: TransactionSnap[];
  suggestions: SuggestionSnap[];
}

interface Sealed extends UndoBody {
  exp: number;
}

export type OpenedUndo =
  { ok: true; body: UndoBody } | { ok: false; reason: "bad" | "expired" };

function sign(body: string): string {
  return createHmac("sha256", config.secretKey).update(body).digest("base64url");
}

export function sealUndo(body: UndoBody, now = Date.now()): string {
  const full: Sealed = { ...body, exp: now + UNDO_MS };
  const encoded = Buffer.from(JSON.stringify(full)).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

export function openUndo(token: string, now = Date.now()): OpenedUndo {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return { ok: false, reason: "bad" };
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(encoded);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "bad" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "bad" };
  }
  if (!isSealed(parsed)) return { ok: false, reason: "bad" };
  if (now > parsed.exp) return { ok: false, reason: "expired" };
  const { exp: _exp, ...body } = parsed;
  return { ok: true, body };
}

function isSealed(value: unknown): value is Sealed {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.exp === "number" &&
    typeof row.groups === "number" &&
    Array.isArray(row.merchants) &&
    Array.isArray(row.transactions) &&
    Array.isArray(row.suggestions)
  );
}
