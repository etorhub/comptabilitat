# 37. The other screens at 390 px

Status: ready
Depends: 18, 21, 26, 27, 28, 29, 30
Touches: src/components/layout.ts, src/routes/analytics/, src/routes/alerts/, src/routes/workspaces/, src/routes/users/, src/routes/connections/, src/routes/jobs/
Screen: Phone

Story: `SCREENS.md` §11, "every screen works at 390 px".

## Do

Informes, Avisos, Configuració and Administració work at 390 px. No horizontal scroll, except a control that is itself a scroller. Touch targets are at least 44 px. Same server components as the desktop; only the layout changes.

## Do not

Do not redesign those screens. Do not add behaviour. Inici, Moviments, Revisa and Previsió are tasks 32–35.

## Done when

- Each of those four screens is usable at 390 px without the page scrolling sideways.
- Targets are at least 44 px.
- A wide window still shows the desktop layout.

## Verify

At 390 px, open Informes, Avisos, Configuració, `/administracio`, `/administracio/bancs` and `/administracio/tasques`. Widen the window and confirm the desktop layout is back.
