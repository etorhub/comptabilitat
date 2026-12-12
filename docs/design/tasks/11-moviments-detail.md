# 11. The movement detail panel

Status: ready
Depends: 09
Touches: src/routes/transactions/
Screen: Moviments

Artboard: `reference/desktop/Moviments.dc.html`, the side panel. Story: `SCREENS.md` §2.

## Do

On a wide screen, choosing a row loads a detail panel with `hx-get`, without a full page reload. The panel shows merchant, date, account and amount; category, etiquetes ("Afegeix"), and a note; the rule in words and "Canvia la regla"; the bank's concepte and the masked IBAN. One action: "Deixa'l fora dels informes". The panel reads as a card (`--surface`, `--line`).

Decided on 2026-12-12: "És una transferència entre comptes" is left out, because transfers are only paired automatically and there is no rule for marking one by hand (task 45). Task 09 already put the rename, reporting-date and tag controls in the panel; keep them.

## Do not

Do not add "Divideix en parts" (task 42). Do not draw `transactions.raw` or an unmasked IBAN. The rule sentence has to match the stored rule.

## Done when

- The panel loads without a full page reload.
- Its rule sentence matches the stored rule.
- "Divideix en parts" is absent.
- The panel is a card on `--surface` with a `--line` border.

## Verify

Open a row on a wide window. The page around it stays. Compare the rule sentence with the merchant's category on another row of the same merchant.
