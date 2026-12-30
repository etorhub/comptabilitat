# 46. Delete a bank, and access that fits

Status: done
Depends: 27, 28
Touches: src/routes/connections/, src/routes/users/, src/services/connections.ts, src/services/consent.ts
Screen: Administració

Artboards: `reference/desktop/Administracio.dc.html`, `reference/desktop/AdministracioEsborra.dc.html`, `reference/mobile/MAcces.dc.html`, `reference/mobile/MBancs.dc.html`. Story: `SCREENS.md` §8.

## Do

"Esborra" on every bank card, and "Esborra les marcades" for several. The question opens inside the card, or above the list for a group, and says how many accounts and movements there are, that the movements stay, and that the balance and the bills stop counting. Connecting the bank again gives the accounts their espai and history back. Accés: the roles explained above the matrix, the administrator pill under the name, and one block per person below 1100 px.

## Do not

Do not delete an account or a movement. Do not add a migration. Do not show a full IBAN. Do not let anything on Accés open an espai to an administrator.

## Done when

- A deleted connection is off the page, is not synced or renewed, and its movements are where they were.
- A group is deleted whole or not at all.
- At 390 and 1024 px, no column of Accés or Bancs is cut.

## Verify

On `/administracio/bancs`, with two connections, delete one from its card and see its movements still in Moviments. Mark two and delete them together. Open `/administracio` at 390 px.
