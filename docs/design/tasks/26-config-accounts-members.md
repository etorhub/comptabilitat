# 26. Comptes and membres, read only

Status: ready
Depends: 22
Touches: src/routes/workspaces/
Screen: Configuració

Story: `SCREENS.md` §7, Comptes and Membres.

## Do

Comptes lists this espai's accounts: bank, masked IBAN, balance, and "Gestiona a Administració". Membres lists the people and their role, and "Gestiona l'accés". Avatars use `--on-ink`. Drop `legacy` on this page so that shows in dark. Other pages keep it. Neither section edits the bank or the membership; both link to Administració.

## Do not

Do not show a full IBAN. Do not grant access from this page. Do not change who sees Configuració (task 00).

## Done when

- Each account shows the bank, the masked IBAN and the balance.
- Members show their role, and access is changed only in Administració.
- Avatars use `--on-ink` in dark mode.

## Verify

On Configuració, the accounts match Administració's list for this espai, and the IBAN is masked. "Gestiona l'accés" opens Administració.
