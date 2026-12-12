# 10. Moviments filters

Status: ready
Depends: 09
Touches: src/routes/transactions/, src/routes/transactions/transactions.schema.ts
Screen: Moviments

Story: `SCREENS.md` §2, the filter bar.

## Do

The filter bar is period, Categoria, Comerç, Compte, Etiqueta, Import. Every filter narrows the list and the summary together. "Mostra {the previous month}" keeps the filters. Exporta stays available and is never the filled button.

Decided on 2026-12-12:

- The screen opens on the current month. A search with no chosen period looks across all history. The CSV export covers the same rows as the screen.
- The filters the board does not draw (operation type, card, the three checkboxes) stay, under "Més filtres".

## Do not

Do not build the Transferències view (task 41). The tab and its count belong to task 09. Do not move filter state out of the query string.

## Done when

- Each filter narrows the rows and the summary together.
- Paging to the previous month keeps the filters.
- Exporta is present and is not the primary button.

## Verify

Filter by a category, read the summary, then load the previous month and confirm the category is still applied. The filled button on the page is not Exporta.
