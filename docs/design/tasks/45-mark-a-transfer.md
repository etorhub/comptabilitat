# 45. Mark a transfer by hand

Status: blocked
Depends: none
Touches: none
Screen: Moviments

`SCREENS.md` §2, the detail panel's "És una transferència entre comptes". There is no rule behind it: `src/services/transfers.ts` pairs a debit and a credit only when it finds both.

## Do

Do not start. A person decides whether one movement can be marked alone or the other side has to be picked, then sets `Status` to `ready` and writes the **Do**.

## Do not

Do not invent the rule. Money that leaves the reports on its own makes a month wrong and still look right.

## Done when

- The decision is written in this file.
- `Status` is `ready`, and a later session has shipped it and set `Status` to `done`.

## Verify

There is nothing to verify until the decision exists.
