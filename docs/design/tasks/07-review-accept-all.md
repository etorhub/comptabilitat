# 07. Accept every proposal

Status: needs-decision
Depends: 03
Touches: src/routes/transactions/, src/services/categorization.ts
Screen: Per revisar

Story: `SCREENS.md` §1, "Accepta les N propostes".

## Do

Above the list: progress ("0 de 6 comerços") and "Accepta les N propostes". It accepts only rows that have a proposal. It is not a filled button; the focused row's Accepta stays the only one. The toast offers "Desfés" for about six seconds, and Desfés puts those movements back. In dark mode the toast is the inverse of the page, and its check uses `--pos-on-ink`. Drop `legacy` on this page so that check is visible. Other pages keep it.

## Do not

Do not accept a row that has no proposal. Do not rewrite a movement that already had a category. Desfés undoes this action, not the whole history.

## Done when

- The button accepts only rows with a proposal, and it is not the filled button on the page.
- The toast offers Desfés, and Desfés restores what this action changed.
- In dark mode the toast is near-white, with the check in `--pos-on-ink`.

## Verify

Accept all on a queue that has one row without a proposal. That row remains. Press Desfés and the accepted rows are pending again.
