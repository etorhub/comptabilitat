/**
 * One row per comerç, and the sentences the queue draws.
 *
 * No database: the grouping is pure, and a masked moviment has to stay masked
 * before any query result is allowed near a template.
 */

import { describe, expect, test } from "bun:test";

import { ReviewRegion } from "../../src/routes/transactions/transactions.fragment.ts";
import {
  alsoLabel,
  groupReview,
  pickAlternatives,
  progressLabel,
  reviewAnswer,
  reviewDateSpan,
  skipSentence,
  type CatalogCategory,
  type ReviewMovementInput,
} from "../../src/services/review-group.ts";

function category(
  partial: Partial<CatalogCategory> & Pick<CatalogCategory, "id" | "name">,
): CatalogCategory {
  return {
    parentId: null,
    parentName: null,
    kind: "expense",
    color: "#16a34a",
    ...partial,
  };
}

function movement(
  partial: Partial<ReviewMovementInput> & Pick<ReviewMovementInput, "id">,
): ReviewMovementInput {
  return {
    bookingDate: "2026-11-16",
    amount: "-10.00",
    description: "Mercadona",
    descriptionHint: null,
    last4: "4242",
    merchantId: 7,
    merchantName: "Mercadona",
    normalizedName: "mercadona",
    isMasked: false,
    categoryId: null,
    categorySource: "none",
    ...partial,
  };
}

const alimentacio = category({ id: 1, name: "Alimentació" });
const supermercat = category({
  id: 2,
  name: "Supermercat",
  parentId: 1,
  parentName: "Alimentació",
});
const forn = category({ id: 3, name: "Forn", parentId: 1, parentName: "Alimentació" });
const benzina = category({ id: 4, name: "Combustible", parentId: 5, parentName: "Transport" });
const nomina = category({ id: 6, name: "Nòmina", kind: "income" });
const catalog = [alimentacio, supermercat, forn, benzina, nomina];

describe("groupReview", () => {
  test("two moviments of one comerç are one row", () => {
    const groups = groupReview(
      [
        movement({ id: 1, bookingDate: "2026-11-28", amount: "-6.00" }),
        movement({ id: 2, bookingDate: "2026-11-16", amount: "-10.50" }),
      ],
      catalog,
      [],
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]?.key).toBe("m-7");
    expect(groups[0]?.movements.map((row) => row.id)).toEqual([1, 2]);
    expect(groups[0]?.amount).toBe("-16.50");
    expect(reviewDateSpan(groups[0]?.movements.map((row) => row.bookingDate) ?? [])).toBe(
      "16–28 nov.",
    );
  });

  test("a masked moviment and one with no comerç are their own rows", () => {
    const groups = groupReview(
      [
        movement({ id: 1 }),
        movement({
          id: 2,
          isMasked: true,
          merchantId: 7,
          merchantName: "Mercadona",
          description: "Privat",
          descriptionHint: "COMPRA TARG 4242",
          categoryId: 2,
          categorySource: "merchant",
        }),
        movement({
          id: 3,
          merchantId: null,
          merchantName: null,
          normalizedName: null,
          description: "Bizum Anna",
        }),
      ],
      catalog,
      [],
    );

    expect(groups.map((group) => group.key).toSorted()).toEqual(["m-7", "t-2", "t-3"]);
    const masked = groups.find((group) => group.key === "t-2");
    expect(masked?.proposal).toBeNull();
    expect(masked?.caption).toBeNull();
    expect(masked?.canRename).toBe(false);
    expect(masked?.canShare).toBe(false);
    expect(masked?.displayName).toBe("Privat");
  });

  test("the bank text is kept only when it is not the clean name", () => {
    const [same] = groupReview(
      [movement({ id: 1, description: "mercadona", descriptionHint: "Mercadona" })],
      catalog,
      [],
    );
    expect(same?.caption).toBeNull();

    const [different] = groupReview(
      [movement({ id: 1, descriptionHint: "COMPRA MERCADONA SA" })],
      catalog,
      [],
    );
    expect(different?.caption).toBe("COMPRA MERCADONA SA");
  });

  test("no proposal means no alternatives", () => {
    const [group] = groupReview([movement({ id: 1 })], catalog, []);
    expect(group?.proposal).toBeNull();
    expect(group?.alternatives).toEqual([]);
  });

  test("a stored category nobody chose is the proposal", () => {
    const [group] = groupReview(
      [movement({ id: 1, categoryId: 2, categorySource: "merchant" })],
      catalog,
      [4, 3],
    );
    expect(group?.proposal?.name).toBe("Supermercat");
    expect(group?.alternatives.map((alt) => alt.name)).toEqual(["Combustible", "Forn"]);
  });
});

describe("a person's category", () => {
  test("is never offered back as a proposal", () => {
    const [group] = groupReview(
      [movement({ id: 1, categoryId: 2, categorySource: "user" })],
      catalog,
      [],
    );
    expect(group?.proposal).toBeNull();
  });
});

describe("pickAlternatives", () => {
  test("recent leaves of the same kind come first, then siblings, never the proposal", () => {
    const alternatives = pickAlternatives(supermercat, [nomina, benzina, supermercat], catalog);
    expect(alternatives.map((alt) => alt.id)).toEqual([benzina.id, forn.id]);
  });
});

describe("the sentences", () => {
  test("the answer follows the comerços", () => {
    expect(reviewAnswer(1, 1)).toBe("1 moviment de 1 comerç espera categoria");
    expect(reviewAnswer(7, 6)).toBe("7 moviments de 6 comerços esperen categoria");
  });

  test("progress counts what is done and what is left", () => {
    expect(progressLabel(0, 6)).toBe("0 de 6 comerços");
    expect(progressLabel(2, 1)).toBe("2 de 3 comerços");
  });

  test("the other-espai label and the skip sentence name every workspace", () => {
    expect(alsoLabel([])).toBe("");
    expect(alsoLabel(["Personal"])).toBe("Aplica-ho també a Personal");
    expect(alsoLabel(["Personal", "Calella"])).toBe("Aplica-ho també a Personal i Calella");
    expect(skipSentence(["Calella"])).toBe("Calella no té aquesta categoria.");
    expect(skipSentence(["Personal", "Calella"])).toBe(
      "Personal i Calella no tenen aquesta categoria.",
    );
  });

  test("a date range drops the repeated month", () => {
    expect(reviewDateSpan(["2026-11-26"])).toBe("26 nov.");
    expect(reviewDateSpan(["2026-11-28", "2026-12-02"])).toBe("28 nov. – 2 des.");
  });
});

describe("the review fragment", () => {
  test("a row with no proposal still says what a choice would reach", async () => {
    const groups = groupReview([movement({ id: 1 })], catalog, []);
    const markup = String(
      await ReviewRegion({
        code: "personal",
        espai: "Pardals",
        groups,
        fets: 0,
        canEdit: true,
        others: [],
      }),
    );
    expect(markup).toContain('data-abast="S&#39;aplica a 1 moviment pendent');
  });

  test("an empty queue is the empty state", async () => {
    const markup = String(
      await ReviewRegion({
        code: "personal",
        espai: "Pardals",
        groups: [],
        fets: 0,
        canEdit: true,
        others: [],
      }),
    );
    expect(markup).toContain("No hi ha res per revisar");
    expect(markup).toContain("Tot té categoria.");
    expect(markup).not.toContain("review-row");
  });

  test("the phone list is in the same fragment as the desktop row", async () => {
    const [group] = groupReview(
      [
        movement({
          id: 1,
          amount: "-10.00",
          categoryId: 2,
          categorySource: "merchant",
        }),
        movement({ id: 2, bookingDate: "2026-11-28", amount: "-6.00" }),
      ],
      catalog,
      [],
    );
    if (!group) throw new Error("falta el grup");
    const markup = String(
      await ReviewRegion({
        code: "personal",
        espai: "Pardals",
        groups: [group],
        fets: 0,
        canEdit: true,
        others: ["Calella"],
      }),
    );
    expect(markup).toContain("revisio-moviments");
    expect(markup).toContain("16 nov.");
    expect(markup).toContain("Aplica-ho també a Calella");
    expect(markup).toContain("Accepta");
    expect(markup).toContain('data-recorda="1"');
    expect(markup).toContain("Una altra categoria");
    expect(markup).toContain("Salta");
    expect(markup).toContain("Pardals · comerç 1 de 1");
  });

  test("the queue lands on the comerç that was next, not the first one left", async () => {
    const groups = groupReview(
      [
        movement({ id: 1, merchantId: 7, merchantName: "Mercadona" }),
        movement({
          id: 2,
          merchantId: 8,
          merchantName: "Farmacia",
          normalizedName: "farmacia",
          description: "Farmacia",
        }),
      ],
      catalog,
      [],
    );
    const second = groups[1];
    if (!second) throw new Error("falta el segon");
    const markup = String(
      await ReviewRegion({
        code: "personal",
        espai: "Pardals",
        groups,
        fets: 0,
        canEdit: true,
        others: [],
        focusKey: second.key,
      }),
    );
    expect(markup).toMatch(
      new RegExp(`class="review-row is-focus"\\s+id="revisio-${second.key}"`),
    );
    expect(markup).toContain("Pardals · comerç 2 de 2");
  });
});
