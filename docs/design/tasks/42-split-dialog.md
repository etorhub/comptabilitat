# 42. The split dialog

Status: needs-decision
Depends: none
Touches: none
Screen: Moviments

Artboards: `reference/desktop/MovimentsDivideix.dc.html` and `reference/mobile/MDivideix.dc.html`. The parts of a movement need a table of their own, so the decision is whether to add that migration.

`HANDOFF.md` lists the split dialog and the delete confirmations that are not already specified. `SCREENS.md` §2 says "Divideix en parts" stays out. Deleting a category that has movements is task 24, which is specified, and is not this task.

## Do

Do not start. When the migration is approved, a person sets `Status` to `ready` and writes the **Do**.

## Do not

Do not add "Divideix en parts". Do not invent a delete confirmation the screens do not describe.

## Done when

- `Status` is `ready`, and a later session has shipped it and set `Status` to `done`.

## Verify

There is nothing to verify until it is built.
