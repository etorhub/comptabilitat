# 43. The search palette

Status: ready
Depends: none
Touches: src/routes/, src/services/, src/components/layout.ts, public/
Screen: Shell

Spec: `reference/shared/CercaSpec.dc.html` (sections 6.1 to 6.7). Artboards: `reference/desktop/Cerca.dc.html`, `CercaResultats.dc.html`, `CercaFiltres.dc.html`, and `reference/mobile/MCerca.dc.html`. The dimmed Inici behind them is only a backdrop.

## Do

"Cerca" opens a dialog from every espai page: ⌘K on Apple devices, Ctrl K elsewhere, `/` when nobody is typing, full screen on a phone. The server picks the label. `GET /e/:codi/cerca` returns the list as HTML and the box asks for it 150 ms after the last key. The list, the groups, the ranking and the keys are in 6.1, 6.3 and 6.4.

A parser in a module of its own turns what is typed into the filters Moviments already takes, with a test for every row of 6.2. Each one shows as a chip, and "Obre-ho a Moviments" is a plain link to the same set. Once there is a chip, the results are movements, with a count, a total and an average beside them that leave transfers out.

The scope starts at the current espai. "Tots els espais" covers the ones the person can open. Administració entries are for administrators. A masked movement is never found by its merchant or its bank text.

## Do not

Do not add a migration without asking: start with the search Moviments has today, folding accents in the query. The full-text index and the one-wrong-letter match of 6.2 need a migration or an extension, so they wait for a yes. Do not build "Recents" yet: the spec keeps it in the browser, and the application keeps no state there. No client framework and no JSON for the browser.

## Done when

- Every row of 6.2 has a test, except the wrong letter.
- The count and total of a search match Moviments opened from it.
- Nothing from an espai the person cannot open appears, in results or in counts.
- A masked movement is not found by the text it hides.
- It works with the keyboard alone, and a screen reader hears a dialog and its list.

## Verify

As `demo@exemple.cat`, type `combustible > 40 nov`, read the count and total, and open it in Moviments. As `parella@exemple.cat`, search all espais for a merchant that only Personal has: there is no result.
