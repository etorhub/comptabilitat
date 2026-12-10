import { describe, expect, test } from "bun:test";

import { catalogueText } from "../../src/copy.ts";

/**
 * Forms that have shown up without their accent. A catalogue string that
 * contains one of these, as a whole word, is a bug.
 */
const BARE = [
  "Previsio",
  "Configuracio",
  "Analisi",
  "Nomina",
  "Acces",
  "bancaries",
  "Sincronitzacio",
  "Classificacio",
  "nomes",
  "aqui",
  "caracters",
];

describe("copy catalogue", () => {
  test("rendered strings keep their accents", () => {
    const text = catalogueText();
    for (const bare of BARE) {
      const pattern = new RegExp(`(?<![\\p{L}])${bare}(?![\\p{L}])`, "u");
      expect(pattern.test(text)).toBe(false);
    }
  });
});
