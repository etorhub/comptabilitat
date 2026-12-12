# 30. The phone tab bar

Status: ready
Depends: 01
Touches: src/components/layout.ts
Screen: Phone

Artboard: `reference/shared/MTabBar.dc.html`. Story: `SCREENS.md` §11.

## Do

The tab bar is already drawn in `src/components/layout.ts`. Bring it in line with the five tabs: Inici, Moviments, Revisa, Previsió, Més. The bar uses `--surface`; the active tab uses `--primary-mark`. Touch targets are at least 44 px. `#comptador-revisio` is drawn once. Below 800 px that node sits on the Revisa tab; above it, on the sidebar's Moviments item. It is never in both, because a second copy stays stale when a categorisation returns the out-of-band swap. Desktop keeps the sidebar. Same server components; this is layout. The tab bar is part of the shell, so it follows the theme task 01 left in place rather than a second `legacy` switch.

## Do not

Do not build the phone pages themselves (tasks 31–35 and 37). Do not add a client router. Do not bring the xat back. Do not draw a second `#comptador-revisio` or `#comptador-avisos`.

## Done when

- The five tabs are there at 390 px, and the sidebar is there on a wide window.
- Revisa shows the pending count, and it is the same single node as the sidebar count.
- The bar uses `--surface` and the active tab `--primary-mark`.
- Targets are at least 44 px.

## Verify

At 390 px, open Inici, Moviments, Revisa and Previsió from the bar. Widen the window and confirm the sidebar is back and the bar is gone.
