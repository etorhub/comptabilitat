import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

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

/** The same, in the sentences of the application. `carácters` has the wrong one. */
const SENTENCES = [
  ...BARE,
  "carácters",
  "Nomes",
  "Aixo",
  "aixo",
  "serie",
  "sessio",
  "peticio",
  "pagina",
  "minim",
  "numeros",
  "no es valida",
  "no es correcta",
  "es massa",
];

describe("copy catalogue", () => {
  test("rendered strings keep their accents", () => {
    const text = catalogueText();
    for (const bare of BARE) {
      const pattern = new RegExp(`(?<![\\p{L}])${bare}(?![\\p{L}])`, "u");
      expect(pattern.test(text)).toBe(false);
    }
  });

  // Most of what a screen says is written where it is drawn, not in the
  // catalogue. Only text with a space counts: a lone word is a field or a URL.
  test("nor do the sentences written in the templates and the errors", async () => {
    const bare = new RegExp(`(?<![\\p{L}/_-])(${SENTENCES.join("|")})(?![\\p{L}/_=-])`, "u");
    const found: string[] = [];
    for await (const file of new Glob("src/{routes,components,middleware}/**/*.ts").scan()) {
      const source = await Bun.file(file).text();
      for (const [literal] of source.matchAll(/"[^"\n]* [^"\n]*"/g)) {
        if (bare.test(literal.replace(/\$\{[^}]*\}/g, ""))) found.push(`${file}: ${literal}`);
      }
    }
    expect(found).toEqual([]);
  });
});
