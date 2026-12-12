# 25. Etiquetes explain themselves

Status: ready
Depends: 22
Touches: src/routes/tags/, src/routes/workspaces/
Screen: Configuració

Story: `SCREENS.md` §7, Etiquetes.

## Do

The Etiquetes section is not a ledger. An empty state explains that a tag is a project across categories, and links to Moviments, which is where a tag is added. A tag that exists is a row with its name and a count, and deleting it does not delete movements.

## Do not

Do not turn the section into the Informes cards (task 18). Do not add a tag from this section.

## Done when

- The empty state explains a tag and links to Moviments.
- A tag that exists can be renamed or deleted without deleting its movements.

## Verify

Open Configuració on an espai. The section matches the sentence above. Delete a tag and confirm the movements are still on Moviments, untagged.
