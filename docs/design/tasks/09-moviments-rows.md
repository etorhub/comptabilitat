# 09. Moviments rows

Status: done
Depends: 02
Touches: src/routes/transactions/
Screen: Moviments

Artboard: `reference/desktop/Moviments.dc.html`, the list. Story: `SCREENS.md` §2.

## Do

Tabs: Tots (count), Per revisar (count), Transferències (count). The Transferències tab shows its count and keeps the filtered list it already opens; the designed view is task 41. A tab with nothing to count shows no number. One row per movement: initial, clean merchant name, account or card last four, Recurrent and Transferència as badges rather than tags, the category control, the amount. The raw bank text shows only when it differs from the clean name, and never as the title. Rows are grouped by day, with the day's total in the heading. A summary line states the count and the sum of the rows. The existing multi-select uses `BulkBar` ("3 seleccionats", total, Categoria) and floats on `--surface-overlay`. A selected row is `--primary-soft` with a 3 px `--primary-mark` bar. Tags always show on the row; notes stay off it until hover. Drop `legacy` on this page so the selected-row colours are visible in dark. Other pages keep it.

Decided on 2026-12-12: no control is lost. Renaming the bank text, the reporting date and adding or removing tags moved from the row to the detail panel.

## Do not

Do not build the designed Transferències view (task 41) or the split dialog (task 42). Do not remove the category menu from task 02; task 12 turns it into a chip. Do not rebuild the filters (task 10) or the detail panel (task 11).

## Done when

- Tots, Per revisar and Transferències are tabs with counts. Transferències opens the same list, filtered.
- The bank text is secondary, and only when it differs from the clean name.
- Day totals are right, and the summary equals the sum of the rows.
- Recurrent and Transferència are badges, distinct from tags.
- The bulk bar is `BulkBar`, and a selected row uses `--primary-soft` and `--primary-mark`.

## Verify

On `/e/pardals/moviments`, check a day heading against the amounts under it, and the summary against the page. Select two rows and read the bulk bar.
