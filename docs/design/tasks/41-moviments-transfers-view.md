# 41. The Transferències view

Status: done
Depends: none
Touches: src/services/transactions.ts, src/routes/transactions/
Screen: Moviments

Artboards: `reference/desktop/MovimentsTransferencies.dc.html` and `reference/mobile/MTransferencies.dc.html`. Approved on 30 December 2026.

## Do

The tab opens two kinds of list: the pairs between accounts of this installation, which stay out of the totals, and the transfers with somebody else, which count. A pair opens a panel with both sides and why it does not count. Transfers received have a heading of their own, which the artboard does not draw because its data has none.

## Do not

Transfers stay out of the income and expense totals by the rules already in `src/services/transfers.ts`. Do not name an account, or its espai, to a person who cannot open that espai. Marking a transfer by hand is task 45.

## Done when

- A pair with both sides in the espai is one line, and the tab counts it once.
- The period, the account, the amount and the search filter both lists.
- The person with one espai reads "Un altre compte" where the other side is not theirs.

## Verify

`/e/personal/moviments?vista=transferencies` as the demo user, and the same page of Calella as the viewer.
