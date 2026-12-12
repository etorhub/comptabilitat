# 05. The review panel says what accept will do

Status: needs-decision
Depends: 03
Touches: src/routes/transactions/, src/services/merchants.ts
Screen: Per revisar

Artboard: `reference/desktop/Revisio.dc.html`, the "Si acceptes" panel. Story: `SCREENS.md` §1.

## Do

A side panel, "Si acceptes", states the decision before it is made: merchant, category, how many pending movements, and which espai. The sentence matches what accepting actually does. The merchant's display name can be edited there ("Es mostrarà així a tot arreu") and the new name is what every screen shows. The panel lists the shortcuts (J/K, ↵, 1, 2, E, S). Task 06 is what makes those keys work.

## Do not

Do not add "Aplica-ho també…" (task 08). Do not add the keyboard shortcuts (task 06). Renaming must not merge two merchants or cross an espai boundary.

## Done when

- The panel's counts and espai match the accept that follows.
- Renaming the merchant changes its name everywhere it is shown in this espai.
- The other-espai checkbox is absent.

## Verify

Accept a merchant and compare the panel's sentence with the rows that changed. Rename it, then find the new name on Moviments and on Inici's latest movements.
