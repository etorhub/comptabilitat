# 04. The review queue says what it is for

Status: needs-decision
Depends: 03
Touches: src/routes/transactions/
Screen: Per revisar

Story: `SCREENS.md` §1, the answer sentence and the single filled button.

## Do

The view opens with the sentence it exists to say ("7 moviments de 6 comerços esperen categoria") and one line under it: what you confirm applies to the whole merchant within this espai. Only the focused row's "Accepta ↵" is filled. The other rows use a ghost or outlined button. The subtitle is one line.

## Do not

Do not add the keys (task 06). Do not name a model, and do not add a chat or a new source of proposals. The sentence counts what the queue is showing.

## Done when

- The answer sentence is first, and its counts match the rows.
- One line says the confirmation applies to the merchant in this espai.
- Only the focused row has a filled button.

## Verify

On `/e/pardals/moviments?vista=revisar`, the sentence matches the rows on screen, and only one Accepta is filled.
