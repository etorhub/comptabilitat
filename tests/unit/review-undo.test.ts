/**
 * The bulk-accept "Desfés" token. It expires, and a changed byte is refused.
 * Nothing here touches the database.
 */

import { describe, expect, test } from "bun:test";

import { openUndo, sealUndo, UNDO_MS, type UndoBody } from "../../src/services/review-undo.ts";

const body: UndoBody = {
  groups: 2,
  merchants: [
    {
      id: 4,
      created: false,
      writtenAt: 1_700_000_000_000,
      previous: {
        defaultCategoryId: null,
        categorySource: "none",
        isConfirmed: false,
        displayName: "Mercadona",
      },
    },
  ],
  transactions: [
    {
      id: 9,
      writtenAt: 1_700_000_000_100,
      previous: {
        categoryId: 3,
        categorySource: "llm",
        categoryConfidence: 0.8,
        needsReview: true,
      },
    },
  ],
  suggestions: [
    {
      id: 5,
      writtenAccepted: true,
      writtenReviewedAt: 1_700_000_000_200,
      previousAccepted: null,
      previousReviewedAt: null,
    },
  ],
};

describe("sealUndo", () => {
  test("round-trips the snapshot and drops the expiry", () => {
    const opened = openUndo(sealUndo(body, 1_000), 1_000);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.body).toEqual(body);
  });

  test("a tampered signature is refused", () => {
    const token = sealUndo(body, 1_000);
    const opened = openUndo(`${token.slice(0, -1)}x`);
    expect(opened).toEqual({ ok: false, reason: "bad" });
  });

  test("it expires six seconds after it was sealed", () => {
    const token = sealUndo(body, 5_000);
    expect(openUndo(token, 5_000 + UNDO_MS).ok).toBe(true);
    expect(openUndo(token, 5_000 + UNDO_MS + 1)).toEqual({ ok: false, reason: "expired" });
  });
});
