# 06. Review keys

Status: needs-decision
Depends: 02, 04, 05
Touches: src/routes/transactions/
Screen: Per revisar

Story: `SCREENS.md` §1, the shortcuts. The panel from task 05 already lists them; this task makes them work.

## Do

J and K move to the next and previous merchant. ↵ accepts the focused row. 1 and 2 pick the two alternatives on the row. E opens the category menu from task 02, with "Recorda-ho" ticked. S skips. While that menu is open, 1–3 belong to it and the row does not also take them. Focus is always visible. In dark mode the focused row's bar is `--primary-mark`. The shortcut list stays the one in the panel from task 05. Drop `legacy` on this page so the focus bar is visible in dark. Other pages keep it.

## Do not

Do not invent a client store for the cursor. The focused row can live in the query string. Do not build a second category menu, and do not add a second shortcut list.

## Done when

- J, K, ↵, 1, 2, E and S do what the list says.
- Focus is visible, and in dark mode the bar is `--primary-mark`.
- E opens the existing menu with "Recorda-ho" ticked.

## Verify

On the review queue, move with J and K, accept with ↵, open the menu with E, and skip with S. The focused row is obvious in light and in dark.
