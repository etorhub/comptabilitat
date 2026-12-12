# 03. The review queue lists each merchant once

Status: needs-decision
Depends: 02
Touches: src/routes/transactions/, src/services/transactions.ts, src/services/categorization.ts
Screen: Per revisar

Artboard: `reference/desktop/Revisio.dc.html`, the row only. Story: `SCREENS.md` §1.

## Do

Per revisar is a view of Moviments (`?vista=revisar`), grouped by merchant. One row shows the initial, the clean name, the count, the date range, the raw bank text as secondary metadata, the total, and the proposal pre-selected when one is stored, with two alternatives beside it. Accepta applies that proposal and writes one merchant → category rule for this espai, categorising that merchant's pending movements. "Una altra…" opens the menu from task 02 with "Recorda-ho" ticked. A merchant with no proposal has no Accepta: it says "Sense proposta: tria'n una" and offers "Tria…", which opens the same menu. An empty queue shows an empty state. Suggested chips stay readable in dark mode. Drop `legacy` on this page so that check is visible. Other pages keep it.

## Do not

Do not add the answer sentence (task 04), the side panel (task 05), the keys (task 06), accept-all (task 07), or the other-espai checkbox (task 08). Leave the category menu from task 02 in place; do not rebuild it. Do not rewrite a movement that already has a category.

## Done when

- No merchant appears twice.
- A row with a stored proposal shows it pre-selected, with two alternatives, "Una altra…", and Accepta.
- A row with no proposal offers "Tria…" and has no Accepta.
- Accepting saves one rule for this espai and categorises its pending movements, and leaves movements that already had a category.
- An empty queue shows an empty state, not an empty table.
- Suggested chips stay readable in dark mode.

## Verify

Sign in as `demo@exemple.cat`. Open `/e/pardals/moviments?vista=revisar`. Each merchant is one row. Accept one. Its pending movements in Pardals take the category, and a movement that already had one does not.
