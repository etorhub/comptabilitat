# 34. Revisa on a phone

Status: needs-decision
Depends: 02, 08, 30
Touches: src/routes/transactions/, src/components/
Screen: Phone

Artboard: `reference/mobile/MCategoria.dc.html`. Story: `SCREENS.md` §11, Revisa, and §9.

## Do

At 390 px, Revisa shows one merchant at a time ("{espai} · comerç 1 de 6", "Salta"), its movements, the proposal as the main button, two alternatives, "Una altra categoria", and the note of what the decision reaches. It uses the same accept path as the desktop queue, including the other-espai checkbox once task 08 has added it. "Una altra categoria" opens the menu from task 02 as a bottom sheet, with `--scrim` behind it and `--shadow-3`. Targets are at least 44 px.

## Do not

Do not implement a second categorisation path. Do not build a desktop sheet. The desktop menu stays a menu.

## Done when

- One merchant is on screen, and Salta moves to the next.
- Accepting does what the desktop accept does, including another espai when that box is ticked.
- The sheet uses `--scrim` and `--shadow-3`.
- Desktop and phone render the same server components.

## Verify

At 390 px, accept a merchant and confirm the desktop queue agrees. Open "Una altra categoria" and close the sheet. On a wide window the menu is not a sheet.
