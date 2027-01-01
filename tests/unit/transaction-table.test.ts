/**
 * The structure of the transaction table's form.
 *
 * These tests look at **the markup**, not at the route, because the problem
 * they prevent only exists in the browser: if two things on the page share a
 * field name and both are inside the same `<form>`, HTMX sends them all in
 * any request that is not a `GET` —and, worse still, the form's ones
 * **shadow** the one on the element you touched.
 *
 * This really happened: each row's category picker was inside the bulk
 * selection form, so changing one row's category saved the last row's. The
 * route tests did not see it because they send the body by hand and never do
 * what the browser does.
 */

import { describe, expect, test } from "bun:test";

import { Detail, Row, Table } from "../../src/routes/transactions/transactions.fragment.ts";
import { dayHeader } from "../../src/lib/format.ts";
import { addDays, todayLocal } from "../../src/lib/time.ts";
import type { CategoryGroup } from "../../src/services/categories.ts";
import type { TransactionView } from "../../src/services/transactions.ts";
import { transactionFiltersSchema } from "../../src/routes/transactions/transactions.schema.ts";

const groups: CategoryGroup[] = [
  { tag: "Alimentacio", options: [{ value: 1, text: "Supermercat" }] },
  { tag: "Transport", options: [{ value: 2, text: "Benzina" }] },
];

function transaction(id: number): TransactionView {
  return {
    id,
    bookingDate: "2026-02-10",
    valueDate: null,
    reportingDate: "2026-02-10",
    reportingDateManual: false,
    amount: "-30.00",
    currency: "EUR",
    status: "booked",
    title: `Compra ${id}`,
    description: `Compra ${id}`,
    descriptionHint: null,
    last4: null,
    operationType: "altres",
    counterparty: "",
    merchantId: null,
    merchantName: null,
    categoryId: null,
    categoryName: null,
    categoryColor: null,
    categorySource: "none",
    categoryConfidence: null,
    needsReview: true,
    notes: "",
    tags: [],
    isExcluded: false,
    transferGroupId: null,
    accountId: 1,
    accountName: "Compte",
    accountLabel: null,
    counted: "-30.00",
    isMasked: false,
    seriesId: null,
    seriesLabel: null,
    ibanMasked: "ES91····1330",
  };
}

async function table(canEdit: boolean, howMany = 3): Promise<string> {
  const items = Array.from({ length: howMany }, (_, i) => transaction(i + 1));
  return String(
    await Table({
      code: "personal",
      page: {
        items,
        total: howMany,
        offset: 0,
        limit: 50,
        totalAmount: "-90.00",
        dayTotals: { "2026-02-10": "-90.00" },
      },
      groups,
      filters: transactionFiltersSchema.parse({}),
      canEdit,
    }),
  );
}

/** The `name=`s inside each `<form>` of the markup. */
function fieldsPerForm(markup: string): string[][] {
  const forms: string[][] = [];
  for (const part of markup.split(/<form\b/i).slice(1)) {
    const body = part.split(/<\/form>/i)[0] ?? "";
    forms.push([...body.matchAll(/\sname="([^"]+)"/g)].map((m) => m[1] as string));
  }
  return forms;
}

describe("the transaction table", () => {
  test("each row opens the category menu, and the bar keeps the only select", async () => {
    // This checks nothing on its own: it is here so that the two tests below
    // cannot pass by having found nothing to look at.
    const markup = await table(true, 5);
    expect([...markup.matchAll(/name="category_id"/g)]).toHaveLength(1);
    expect([...markup.matchAll(/data-obre-menu/g)]).toHaveLength(5);
    expect([...markup.matchAll(/name="moviment"/g)]).toHaveLength(5);
    expect(markup).toContain('data-recorda="0"');
    expect(markup).toContain("Sense marcar, només canvia aquest moviment.");
  });

  test("no form carries the same field twice", async () => {
    const forms = fieldsPerForm(await table(true, 5));
    for (const fields of forms) {
      expect(new Set(fields).size).toBe(fields.length);
    }
  });

  test("the category pickers share no form", async () => {
    // This is the crux of it: if they are all inside the same `<form>`, HTMX
    // sends them all and the last one shadows the one you touched.
    const markup = await table(true, 5);
    for (const fields of fieldsPerForm(markup)) {
      expect(fields.filter((c) => c === "category_id").length).toBeLessThanOrEqual(1);
    }
  });

  test("the rows carry no form: nothing of theirs can reach the bar", async () => {
    const markup = await table(true, 3);
    expect(markup).not.toContain("<form");
    expect(markup).toContain('name="etiqueta_bloc"');
  });

  test("the panel's tag field shares no form with the alias or the date", async () => {
    const tagged: TransactionView = { ...transaction(3), tags: ["casament", "obres"] };
    const markup = String(
      await Detail({ code: "personal", transaction: tagged, canEdit: true }),
    );
    for (const fields of fieldsPerForm(markup)) {
      expect(new Set(fields).size).toBe(fields.length);
    }
    expect(markup).toContain('name="nova_etiqueta"');
    expect(markup).toContain('name="display_description"');
    expect(markup).toContain('name="data_comptabilitat"');
  });

  test("each category picker has its own id", async () => {
    const markup = await table(true, 5);
    const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] as string);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("the bulk selection takes only what it should", async () => {
    const markup = await table(true, 3);
    expect(markup).toContain(
      `hx-include="#bloc-categoria, #taula-moviments input[name='moviment']:checked"`,
    );
    expect(markup).toContain(
      `hx-include="#bloc-etiqueta, #taula-moviments input[name='moviment']:checked"`,
    );
  });

  test("whoever only looks sees neither checkboxes nor pickers", async () => {
    const markup = await table(false, 3);
    expect(markup).not.toContain('name="moviment"');
    expect(markup).not.toContain('name="category_id"');
    expect(markup).not.toContain("data-obre-menu");
  });

  test("a viewer's panel has no form", async () => {
    const markup = String(
      await Detail({ code: "personal", transaction: transaction(1), canEdit: false }),
    );
    expect(markup).not.toContain("<form");
  });

  test("the card chip shows the last 4 and never the PAN", async () => {
    const withCard: TransactionView = {
      ...transaction(9),
      title: "Amazon",
      description: "Amazon",
      descriptionHint: "COMPRA WWW.AMAZON, LUXEMBOURG",
      last4: "4017",
      operationType: "targeta",
    };
    const markup = String(
      await Table({
        code: "personal",
        page: {
          items: [withCard],
          total: 1,
          offset: 0,
          limit: 50,
          totalAmount: "-30.00",
          dayTotals: {},
        },
        groups,
        filters: transactionFiltersSchema.parse({}),
        canEdit: true,
      }),
    );
    expect(markup).toContain('class="acct"');
    expect(markup).toContain("·4017");
    expect(markup).toContain("Targeta acabada en 4017");
    expect(markup).not.toContain("5489010385484017");
  });

  test("a transfer shows the label without being an own-account transfer", async () => {
    const transfer: TransactionView = {
      ...transaction(10),
      title: "María Lourdes Cortés Braña",
      description: "María Lourdes Cortés Braña",
      operationType: "transferencia",
      transferGroupId: null,
    };
    const markup = String(
      await Table({
        code: "personal",
        page: {
          items: [transfer],
          total: 1,
          offset: 0,
          limit: 50,
          totalAmount: "-30.00",
          dayTotals: {},
        },
        groups,
        filters: transactionFiltersSchema.parse({}),
        canEdit: false,
      }),
    );
    expect(markup).toContain("Transferència</span>");
    expect(markup).not.toContain("Traspàs");
  });
});

describe("the row", () => {
  test("the bank's text shows only when it differs from the clean name", async () => {
    const items: TransactionView[] = [
      { ...transaction(1), title: "Amazon EU SARL", description: "Amazon Eu Sarl" },
      { ...transaction(2), title: "Farmacia Central", description: "Rebut farmacia" },
    ];
    const markup = String(
      await Table({
        code: "personal",
        page: {
          items,
          total: 2,
          offset: 0,
          limit: 50,
          totalAmount: "-60.00",
          dayTotals: { "2026-02-10": "-60.00" },
        },
        groups,
        filters: transactionFiltersSchema.parse({}),
        canEdit: true,
      }),
    );

    expect([...markup.matchAll(/class="m-banc"/g)]).toHaveLength(1);
    expect(markup).toContain('<span class="m-banc">Rebut farmacia</span>');
  });

  test("the tags sit on the meta line, before the bank's text", async () => {
    const row: TransactionView = {
      ...transaction(1),
      merchantName: "Farmacia Central",
      title: "Farmacia Central",
      description: "Rebut farmacia",
      tags: ["casament", "obres"],
      notes: "Meitat cadascú",
    };
    const markup = String(await Row({ code: "personal", transaction: row, canEdit: true }));
    const meta = markup.slice(
      markup.indexOf('class="m-meta"'),
      markup.indexOf('class="m-extra'),
    );

    expect(meta).toContain(">casament</a>");
    expect(meta.indexOf(">obres</a>")).toBeLessThan(meta.indexOf('class="m-banc"'));
    expect(meta.indexOf(">obres</a>")).toBeGreaterThan(0);
    expect(meta).not.toContain("Meitat cadascú");
  });

  test("a category has its colour's dot, and is not drawn as a chosen one", async () => {
    const items: TransactionView[] = [
      { ...transaction(1), categoryId: 1, categoryName: "Salut", categoryColor: "#ef4444" },
    ];
    const page = {
      items,
      total: 1,
      offset: 0,
      limit: 50,
      totalAmount: "-30.00",
      dayTotals: {},
    };
    const filters = transactionFiltersSchema.parse({});
    const markup = String(
      await Table({ code: "personal", page, groups, filters, canEdit: true }),
    );
    expect(markup).toContain("var(--cat-salut)");
    expect(markup).not.toContain("is-picked");
  });

  test("the days are Avui, Ahir and then the date", async () => {
    const today = todayLocal();
    const days = [today, addDays(today, -1), addDays(today, -2)];
    const items = days.map((bookingDate, i) => ({ ...transaction(i + 1), bookingDate }));
    const page = {
      items,
      total: 3,
      offset: 0,
      limit: 50,
      totalAmount: "-90.00",
      dayTotals: {},
    };
    const filters = transactionFiltersSchema.parse({});
    const markup = String(
      await Table({ code: "personal", page, groups, filters, canEdit: false }),
    );
    const heads = [...markup.matchAll(/scope="colgroup"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(heads).toEqual(["Avui", "Ahir", dayHeader(days[2] ?? "")]);
  });

  test("a day has one heading with its total", async () => {
    const markup = await table(true, 3);
    expect([...markup.matchAll(/class="day"/g)]).toHaveLength(1);
    expect(markup).toContain("−90,00");
  });
});
