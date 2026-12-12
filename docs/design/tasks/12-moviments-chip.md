# 12. The category chip

Status: ready
Depends: 02, 09
Touches: src/routes/transactions/, src/components/
Screen: Moviments

Story: `SCREENS.md` §2 and §9.

## Do

The category control on a Moviments row is a chip. Clicking it opens the menu from task 02, with "Recorda-ho" unticked. The picked chip is the inverse of the page (`--ink` / `--on-ink`). Income uses `--pos`. Drop `legacy` on this page so those colours are visible in dark. Other pages keep it.

## Do not

Do not build a second menu. Do not default "Recorda-ho" to ticked on this screen. Per revisar is tasks 03 and 06: there the same menu opens ticked.

## Done when

- The chip opens the one menu, and "Recorda-ho" starts unticked.
- The picked chip uses `--ink` and `--on-ink`; income uses `--pos`.

## Verify

On Moviments, open a chip, apply a category with the box unticked, and confirm only that movement changed. Check the chip in dark mode.
