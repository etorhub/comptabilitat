# 27. Access is a matrix

Status: ready
Depends: none
Touches: src/routes/users/
Screen: Administració

Artboard: `reference/desktop/Administracio.dc.html`, Accés. The routes are `/administracio`, not `/admin`. Story: `SCREENS.md` §8.

## Do

The page subtitle says administration affects the whole installation, and that being an administrator grants no espai. Access is a matrix of people by espai: Sense accés, Pot veure, Pot configurar, plus Administra, with a one-line legend. A change takes effect at once and never grants installation admin by accident. "Convida algú". Password and deactivation live in the person's menu. The admin accent stays the one the shell already uses; do not recolour it.

## Do not

Do not let a matrix click set `isAdmin`. Do not open an espai to someone the control did not name. The byte-identical 404 for a workspace you cannot access stays.

## Done when

- A matrix change takes effect on the next request, and does not grant installation admin.
- An administrator with no membership still cannot open an espai.
- The subtitle states both of those rules.
- No developer command is visible on this page.

## Verify

As `demo@exemple.cat`, set `parella@exemple.cat` to no access on Pardals and sign in as her: Pardals is gone. Confirm her installation-admin flag did not change. Give her Pot veure and confirm she can open it and cannot edit.
