# 44. The login page

Status: done
Depends: none
Touches: src/routes/auth/, src/components/shell.ts
Screen: Sign in

Artboards: `reference/desktop/Entrada.dc.html` and `reference/mobile/MEntrada.dc.html`. Approved on 30 December 2026.

## Do

The mark, a card with Correu and Contrasenya, and who to ask for a new password. "Mostra" shows the password. A wrong pair marks both fields and says one sentence that does not tell which of the two failed.

## Do not

Do not rebuild the user menu. Do not add a way to recover a password.

## Done when

- It follows the theme cookie, and the system without one.
- It works at 390 px without zooming into a field.
- The answer to a wrong password is still the same for an address that exists and one that does not.

## Verify

`/entrada`, signed out, with a wrong password and with the right one.
