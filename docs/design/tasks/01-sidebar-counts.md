# 01. Sidebar counts

Status: ready
Depends: none
Touches: src/components/layout.ts, src/components/workspace-page.ts, AGENTS.md
Screen: Shell

Artboard: `reference/shared/Sidebar.dc.html`. Story: `SCREENS.md` §0.

## Do

Both counters are already drawn by `ReviewCounter` and `AlertCounter`, and `.count.is-warn` already uses `--on-warn`. Check them; do not rebuild them. What is open is the theme: `legacy` forces the whole document light. Change that, and the sentence in `AGENTS.md` that says so, in the same commit.

Moviments in the sidebar shows how many movements are waiting for review. Avisos shows how many alerts are unread, in `warn`. In dark mode that count is dark text on `--on-warn`. Each count is one node (`#comptador-revisio`, `#comptador-avisos`). Task 30 moves the review node onto the phone tab; it does not get a second one. The sidebar follows the person's theme. A page body that is still old markup keeps `legacy` and stays light; that class does not force `data-theme="light"` on the document, or the sidebar cannot go dark.

## Do not

Do not build the search palette (task 43). Do not change who sees Avisos or Configuració (task 00). Do not restyle the rest of the shell, and do not rebuild the user menu. Do not draw either counter twice.

## Done when

- Moviments carries the pending count.
- Avisos carries the alert count, and in dark mode the count uses `--on-warn`.
- The rest of the shell is unchanged.

## Verify

Sign in as `demo@exemple.cat` at http://127.0.0.1:8080. Open an espai. Both counts are in the sidebar. Switch to dark and read the alert count.
