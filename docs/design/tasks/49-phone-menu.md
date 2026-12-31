# 49. The phone menu and the bar on top

Status: done
Depends: 30, 31, 37
Touches: src/components/layout.ts, src/components/ui.ts, src/styles/app.css, src/lib/oob.ts
Screen: Phone

Asked for by Etor on 31 December 2026: a hidden sidebar instead of the bottom bar, and one head on every page that says the espai and the section. It replaces the tab bar of task 30 and Més of task 31. There is no artboard.

## Do

Under 800 px the sidebar is a popover that opens from a button at the top left. It is the same node the wide window shows, so each link and each counter is drawn once. Every page has the same bar: the button, the section, and the espai in a pill that opens the menu too. The section is the menu link the page belongs to.

## Do not

Do not change the wide window. Do not change who sees Estalvi, Configuració or Administració. Do not write a script to open the menu.

## Done when

- At 390 px there is no bottom bar, and every section is reached from the menu.
- Every page, administration included, says where it is in the same bar, and the bar stays while scrolling.
- Renaming the espai or changing its colour reaches the bar without reloading.
- Esc, a tap outside and the close button close the menu.

## Verify

At 390 px, open each section from the menu as `demo@exemple.cat`, in light and in dark. Widen the window and confirm the sidebar is a column again.
