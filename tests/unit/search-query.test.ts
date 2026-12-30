/**
 * What Cerca understands: one test for every row of the table in
 * `docs/design/reference/shared/CercaSpec.dc.html`, section 6.2.
 */

import { describe, expect, test } from "bun:test";

import {
  fold,
  parseQuery,
  targetEspai,
  type Vocabulary,
} from "../../src/services/search-query.ts";

const TODAY = "2026-12-10"; // A Thursday.

const vocabulary: Vocabulary = {
  categories: [
    { id: 1, name: "Transport" },
    { id: 2, name: "Oci" },
    { id: 11, name: "Combustible" },
    { id: 12, name: "Transport públic" },
    { id: 13, name: "Supermercat" },
  ],
  tags: ["obres-cuina", "Viatge a Roma"],
  cards: ["4017"],
  accounts: [{ id: 7, name: "Compte Personal" }],
};

const parse = (query: string) => parseQuery(query, vocabulary, TODAY);
/** The parameters, without the one that only says "all of history". */
const params = (query: string) =>
  Object.fromEntries(parse(query).params.filter(([key]) => key !== "periode"));
const chips = (query: string) =>
  parse(query).chips.map(({ label, value }) => (label === null ? value : `${label} ${value}`));

describe("text", () => {
  for (const query of ["repsol", "bizum maria", "4017", "marc", "7 portes"]) {
    test(`«${query}» stays text`, () => {
      expect(chips(query)).toEqual([]);
      expect(params(query)).toEqual({ cerca: query });
    });
  }

  test("a search looks across all of history", () => {
    expect(parse("repsol").params).toContainEqual(["periode", "tot"]);
  });
});

describe("amounts", () => {
  const cases: [string, string, string | undefined, string | undefined][] = [
    ["13,72", "Import 13,72 €", "13.72", "13.72"],
    ["13.72", "Import 13,72 €", "13.72", "13.72"],
    ["50 €", "Import 50 €", "50.00", "50.00"],
    ["1.250,00", "Import 1.250 €", "1250.00", "1250.00"],
    ["≈ 50", "Import ≈ 50 €", "45.00", "55.00"],
    ["uns 50", "Import ≈ 50 €", "45.00", "55.00"],
    ["> 100", "Import > 100 €", "100.01", undefined],
    [">100", "Import > 100 €", "100.01", undefined],
    ["< 20", "Import < 20 €", undefined, "19.99"],
    ["20–50", "Import 20–50 €", "20.00", "50.00"],
    ["20-50", "Import 20–50 €", "20.00", "50.00"],
    ["entre 20 i 50", "Import 20–50 €", "20.00", "50.00"],
  ];
  for (const [query, chip, min, max] of cases) {
    test(query, () => {
      expect(chips(query)).toEqual([chip]);
      expect(params(query)).toEqual({
        ...(min === undefined ? {} : { import_min: min }),
        ...(max === undefined ? {} : { import_max: max }),
      });
    });
  }

  test("a range the wrong way round is no range", () => {
    expect(chips("50-20")).toEqual([]);
  });
});

describe("money in or out", () => {
  test("ingressos, despeses", () => {
    expect(chips("ingressos")).toEqual(["Ingressos"]);
    expect(params("ingressos")).toEqual({ sentit: "ingressos" });
    expect(params("Despeses")).toEqual({ sentit: "despeses" });
  });
});

describe("dates", () => {
  const cases: [string, string, string, string][] = [
    ["avui", "Avui", "2026-12-10", "2026-12-10"],
    ["ahir", "Ahir", "2026-12-09", "2026-12-09"],
    ["aquesta setmana", "Aquesta setmana", "2026-12-07", "2026-12-13"],
    ["la setmana passada", "La setmana passada", "2026-11-30", "2026-12-06"],
    ["el mes passat", "Novembre 2026", "2026-11-01", "2026-11-30"],
    ["l'any passat", "2025", "2025-01-01", "2025-12-31"],
    ["novembre", "Novembre 2026", "2026-11-01", "2026-11-30"],
    ["març", "Març 2026", "2026-03-01", "2026-03-31"],
    ["nov 2025", "Novembre 2025", "2025-11-01", "2025-11-30"],
    ["novembre de 2025", "Novembre 2025", "2025-11-01", "2025-11-30"],
    ["febrer 2024", "Febrer 2024", "2024-02-01", "2024-02-29"],
    ["2025", "2025", "2025-01-01", "2025-12-31"],
    ["10/12", "10/12/2026", "2026-12-10", "2026-12-10"],
    ["31/12", "31/12/2025", "2025-12-31", "2025-12-31"],
    ["1/2/25", "1/2/2025", "2025-02-01", "2025-02-01"],
  ];
  for (const [query, chip, from, to] of cases) {
    test(query, () => {
      expect(chips(query)).toEqual([`Data ${chip}`]);
      expect(params(query)).toEqual({ des: from, fins: to });
    });
  }

  test("a month that has not started yet is last year's", () => {
    expect(parseQuery("novembre", vocabulary, "2026-03-05").chips[0]?.value).toBe(
      "Novembre 2025",
    );
  });

  test("a day that does not exist is text", () => {
    expect(chips("31/02")).toEqual([]);
  });
});

describe("names", () => {
  test("a category, whatever its accents and capitals", () => {
    expect(chips("combustible")).toEqual(["Categoria Combustible"]);
    expect(params("SUPERMERCAT")).toEqual({ categoria: "13" });
    // The longest name, not the first word of it.
    expect(params("transport public")).toEqual({ categoria: "12" });
  });

  test("a category can also be searched as text", () => {
    const [chip] = parse("oci").chips;
    expect(chip?.asText).toBe('"oci"');
    expect(chips('"oci"')).toEqual([]);
    expect(params('"oci"')).toEqual({ cerca: "oci" });
  });

  test("a tag", () => {
    expect(chips("#obres-cuina")).toEqual(["Etiqueta obres-cuina"]);
    expect(params("#viatge a roma")).toEqual({ etiqueta: "Viatge a Roma" });
    expect(chips("#cap")).toEqual([]);
  });

  test("a card or an account", () => {
    expect(chips("·4017")).toEqual(["Targeta ·4017"]);
    expect(params("*4017")).toEqual({ targeta: "4017" });
    expect(params("compte personal")).toEqual({ compte: "7" });
    expect(chips("·9999")).toEqual([]);
  });
});

describe("states", () => {
  const cases: [string, Record<string, string>][] = [
    ["per revisar", { revisio: "1" }],
    ["sense categoria", { sense_classificar: "1" }],
    ["recurrents", { recurrents: "1" }],
    ["transferències", { tipus: "transferencia", traspassos: "1" }],
  ];
  for (const [query, expected] of cases) {
    test(query, () => {
      expect(parse(query).chips).toHaveLength(1);
      expect(params(query)).toEqual(expected);
    });
  }
});

describe("another espai", () => {
  const espais = [{ name: "Personal" }, { name: "Pardals" }];

  test("«a pardals»", () => {
    const found = targetEspai("lloguer a pardals nov", espais);
    expect(found?.espai.name).toBe("Pardals");
    expect(found?.chip.without).toBe("lloguer nov");
  });

  test("one the person does not have is only text", () => {
    expect(targetEspai("a calella", espais)).toBeNull();
  });
});

describe("together", () => {
  test("combustible > 40 nov", () => {
    expect(chips("combustible > 40 nov")).toEqual([
      "Categoria Combustible",
      "Import > 40 €",
      "Data Novembre 2026",
    ]);
    expect(parse("combustible > 40 nov").text).toBe("");
  });

  test("each chip knows the query without it", () => {
    expect(parse("combustible > 40 nov").chips.map(({ without }) => without)).toEqual([
      "> 40 nov",
      "combustible nov",
      "combustible > 40",
    ]);
  });

  test("what is left stays text, and the words between do not", () => {
    expect(params("repsol de novembre")).toMatchObject({ des: "2026-11-01" });
    expect(parse("combustible de novembre").text).toBe("");
    expect(parse("repsol > 40").text).toBe("repsol");
  });

  test("a second one of the same kind is text", () => {
    expect(params("combustible supermercat")).toEqual({
      categoria: "11",
      cerca: "supermercat",
    });
  });
});

test("folding keeps the length", () => {
  expect(fold("Crèdit·Ç")).toBe("credit·c");
});
