# 22. Configuració saves itself

Status: ready
Depends: none
Touches: src/routes/workspaces/
Screen: Configuració

Artboard: `reference/desktop/Configuracio.dc.html`, the page and the General section. Story: `SCREENS.md` §7.

## Do

One page, "Configuració de {espai}", with the line that it only affects this espai. Sections: General, Avisos, Comptes, Membres, Categories, Etiquetes. General edits save on their own and confirm it. There is no Desa button. Inputs are as wide as their content. The colour control is swatches plus "Personalitzat", with a live preview of a button, a chip and a nav item, in light and in dark, using the guarded colour. A colour too light for white text says so. The picker warns when a colour is close to red, green or amber. Swatches keep their literal colours. Drop `legacy` on this page so the dark preview is visible. Other pages keep it.

## Do not

Do not build the recipient chips (task 23), the category tree (task 24), etiquetes (task 25), or the comptes and membres lists (task 26). Those sections can be links to the pages that exist today. Do not change who sees this page (task 00).

## Done when

- A General change saves on its own, confirms it, and the page has no Desa button.
- No input is wider than its content.
- The preview updates live, in both themes, using the guarded colour.
- A colour close to red, green or amber raises the warning.
- Swatches keep their literal colours in dark mode.

## Verify

Change the espai name and the colour. The shell updates without a save button. Try a very light colour and a red one, and read the preview in both themes.
