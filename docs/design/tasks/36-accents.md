# 36. Catalan accents

Status: ready
Depends: 37
Touches: src/copy.ts, src/, tests/unit/copy.test.ts
Screen: Copy

Story: `SCREENS.md`, "Catalan accents". `HANDOFF.md` phase 6.

## Do

One pass over the strings that reach a screen. Restore the accents the catalogue already knows how to catch (Previsió, Configuració, Anàlisi, Nòmina, Accés, bancàries, and the rest of the list in `tests/unit/copy.test.ts`). Extend that test when a new bare word shows up. The strings live in `src/copy.ts` where the screen already takes them from there.

## Do not

Do not rename a URL, a query parameter, or a form field. Those are the wire format and stay as they are. Do not rewrite a sentence that is already correct. Do not start a screen task that is already done.

## Done when

- `tests/unit/copy.test.ts` fails on a known bare word in the catalogue.
- The screens this queue has shipped use the accented forms.

## Verify

`bun run ok`. Then open Inici, Moviments, Previsió, Informes, Avisos, Configuració and Administració and read the headings.
