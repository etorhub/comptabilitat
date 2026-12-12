# 17. Informes leaves transfers out

Status: ready
Depends: 16
Touches: src/routes/analytics/, src/services/reports.ts, src/services/transfers.ts
Screen: Informes

Story: `SCREENS.md` §5, the transfers note. The pairing rules are already in `src/services/transfers.ts`.

## Do

The summary states how much was left out ("{amount} de traspassos entre els teus comptes, fora dels totals.") and "Mostra'ls" lists exactly those movements, for that amount. Matched transfers stay out of Ingressos, Despeses and the month chart.

## Do not

Do not change what counts as a transfer. Do not build the Transferències view on Moviments (task 41).

## Done when

- The note's amount is the sum of the movements "Mostra'ls" lists.
- Those movements are in neither Ingressos nor Despeses.

## Verify

On Informes, read the note, open "Mostra'ls", and add the listed amounts. They match the note, and the Despeses figure does not include them.
