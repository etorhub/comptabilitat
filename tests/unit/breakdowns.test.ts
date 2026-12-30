import { describe, expect, test } from "bun:test";

import { categoryColor } from "../../src/lib/category-color.ts";
import { monthSpan } from "../../src/lib/format.ts";
import {
  merchantParts,
  summariseTags,
  type CategoryPart,
  type TaggedMovement,
} from "../../src/services/reports.ts";

const category = (amount: string, transactions: number): CategoryPart => ({
  categoryId: 1,
  categoryName: "Compres",
  color: null,
  amount,
  share: 1,
  transactions,
});

const merchant = (merchantName: string, amount: string, transactions = 1) => ({
  merchantId: 1,
  merchantName,
  amount,
  transactions,
});

const movement = (over: Partial<TaggedMovement> = {}): TaggedMovement => ({
  tags: ["casament"],
  day: "2026-09-10",
  amount: "-10.00",
  categoryName: "Regals",
  color: null,
  merchantId: 1,
  merchantName: "Floristeria",
  ...over,
});

describe("the merchant breakdown", () => {
  test("sums to the same total as the categories", () => {
    const parts = merchantParts(
      [merchant("A", "50.00", 2), merchant("B", "20.00"), merchant("C", "10.00")],
      [category("100.00", 6)],
      1,
    );
    expect(parts.map((p) => [p.name, p.amount, p.transactions])).toEqual([
      ["A", "50.00", 2],
      ["2 comerços més", "30.00", 2],
      ["Sense comerç", "20.00", 2],
    ]);
    expect(parts.reduce((acc, p) => acc + p.share, 0)).toBeCloseTo(1);
  });
});

describe("the tag cards", () => {
  test("count every category, keep empty months and fold the rest into Altres", () => {
    const { tags, expenses } = summariseTags([
      movement({ amount: "-60.00" }),
      movement({ amount: "-30.00", day: "2026-11-02", categoryName: "Restaurants" }),
      movement({ amount: "-6.00", categoryName: "Transport" }),
      movement({ amount: "-4.00", categoryName: null, merchantId: null }),
    ]);
    expect(expenses).toBe("100.00");
    expect(tags).toHaveLength(1);
    expect(tags[0]?.transactionCount).toBe(4);
    expect(tags[0]?.months.map((m) => m.expenses)).toEqual(["70.00", "0.00", "30.00"]);
    expect(tags[0]?.parts.map((p) => [p.name, p.amount])).toEqual([
      ["Regals", "60.00"],
      ["Restaurants", "30.00"],
      ["Altres", "10.00"],
    ]);
    expect(tags[0]?.onlyMerchant).toBeNull();
  });

  test("a movement with two tags counts once in the total, and case does not split a tag", () => {
    const { tags, expenses } = summariseTags([
      movement({ tags: ["casament", "viatge"] }),
      movement({ tags: ["Casament"] }),
    ]);
    expect(expenses).toBe("20.00");
    expect(tags.map((t) => [t.name, t.transactionCount])).toEqual([
      ["casament", 2],
      ["viatge", 1],
    ]);
  });

  test("only a tag with several movements from one merchant gets the suggestion", () => {
    const only = (movements: TaggedMovement[]) =>
      summariseTags(movements).tags[0]?.onlyMerchant ?? null;
    expect(only([movement(), movement()])).toEqual({ id: 1, name: "Floristeria" });
    expect(only([movement()])).toBeNull();
    expect(only([movement(), movement({ merchantId: 2 })])).toBeNull();
    // Two masked movements have no merchant to give away.
    const masked = movement({ merchantId: null, merchantName: null });
    expect(only([masked, masked])).toBeNull();
  });
});

test("a span of months reads as a person would say it", () => {
  expect(monthSpan("2026-11-03", "2026-11-28")).toBe("novembre del 2026");
  expect(monthSpan("2026-07-03", "2026-08-28")).toBe("juliol i agost del 2026");
  expect(monthSpan("2026-04-03", "2026-10-28")).toBe("d'abril a octubre del 2026");
  expect(monthSpan("2025-01-03", "2026-12-28")).toBe("de gener del 2025 a desembre del 2026");
});

test("a seeded category colour becomes its token, a picked one stays", () => {
  expect(categoryColor("#0ea5e9")).toBe("var(--cat-habitatge)");
  expect(categoryColor("#123456")).toBe("#123456");
  expect(categoryColor("red;x:y")).toBe("var(--cat-altres)");
  expect(categoryColor(null)).toBe("var(--cat-altres)");
});
