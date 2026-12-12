# 41. The Transferències view

Status: blocked
Depends: none
Touches: none
Screen: Moviments

`HANDOFF.md` and `SCREENS.md` §2. The view is not designed. The tab may show a count; it does not open a view.

## Do

Do not start. When a design exists, a person sets `Status` to `ready` and writes the **Do**.

## Do not

Do not invent the view. Transfers stay out of the income and expense totals by the rules already in `src/services/transfers.ts`.

## Done when

- A design is linked from this file.
- `Status` is `ready`, and a later session has shipped it and set `Status` to `done`.

## Verify

There is nothing to verify until the design exists.
