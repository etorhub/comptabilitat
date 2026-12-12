# 24. The category tree

Status: ready
Depends: 22
Touches: src/routes/categories/
Screen: Configuració

Story: `SCREENS.md` §7, Categories.

## Do

Categories on this page: Despeses and Ingressos, "Mostra les buides (14)", "Nova categoria". The create form is not sitting on top of the list; "Nova categoria" opens the same inline create as task 02, and that replaces the old form. Parents show their own totals plus their children. Empty categories collapse into one line until asked. "Pròpia" marks only categories the person created. No "sistema" label. Click a name to rename. A row menu replaces the buttons on every row. Deleting a category that has movements asks where to move them, and never deletes the movements.

## Do not

Do not delete movements. The existing 409 while a category has movements stays until a destination is chosen. Do not drop the out-of-band tree. Do not leave the old create form above the list.

## Done when

- Empties are hidden until asked, and there is no "sistema" label.
- A row has a menu, not a button per action.
- Deleting a category with movements moves them and does not delete them.

## Verify

Hide and show the empty categories. Rename one. Delete one that has movements, pick a destination, and confirm the movements are there and nowhere was deleted.
