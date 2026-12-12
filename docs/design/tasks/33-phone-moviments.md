# 33. Moviments on a phone

Status: ready
Depends: 10, 12, 30, 34
Touches: src/routes/transactions/, src/components/layout.ts
Screen: Phone

Story: `SCREENS.md` §11, Moviments.

## Do

At 390 px the filters are horizontally scrolling chips: period, Categoria, Compte, Etiqueta. Day groups are headed "Avui", "Ahir", then dates. The category chip opens the bottom sheet from task 34. No horizontal scroll except the chips. Touch targets are at least 44 px. Same components as the desktop list.

## Do not

Do not build a second menu or a second filter state. Do not add the Transferències view (task 41).

## Done when

- The chips scroll, and the page does not.
- Day headings use Avui, Ahir, then the date.
- The chip opens the same menu as the desktop, as a bottom sheet.
- Targets are at least 44 px.

## Verify

At 390 px, scroll the chips and confirm the page itself does not scroll sideways. Filter by a category and open a chip.
