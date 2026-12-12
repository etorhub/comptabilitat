# 02. Category menu

Status: needs-decision
Depends: none
Touches: src/components/, src/routes/transactions/
Screen: Category menu

Artboard: `reference/shared/CategoryMenu.dc.html`. Rules: `HANDOFF.md`, "Category menu". Story: `SCREENS.md` §9.

One component, used from the category control Moviments already has. Per revisar and the phone call it later; this task does not build those screens.

## Do

Replace that control with the menu. Focus starts in the search field. ↑↓ move, ↵ applies the highlighted item (a stored proposal is highlighted first), 1–3 pick a recent category, Esc closes. The caller chooses the initial tick. On a single movement it starts unticked; when the decision is for the merchant (Per revisar, tasks 03 and 06) it starts ticked. The note says what it reaches. Unticked changes only this movement. Ticked saves a merchant rule for this espai: pending movements and new ones. A rule never rewrites a movement that already has a category. With no match, "Crea-la" creates the category inside a parent and inherits the parent's colour and type; "Crea i aplica" does both. The menu floats on `--surface-overlay`.

## Do not

Do not build the phone bottom sheet (task 34). Do not restyle the Moviments rows (task 09). Do not add a second menu. Creating a category here replaces the create form only for this path; leave Configuració's form until task 24.

## Done when

- One component opens from the existing category control on Moviments.
- The keys above work, and focus starts in the search field.
- Unticked changes only this movement. Ticked writes a rule and does not rewrite movements that already had a category.
- "Crea-la" and "Crea i aplica" create the category inside the chosen parent.
- The menu uses `--surface-overlay`.

## Verify

Sign in as `demo@exemple.cat`. On `/e/pardals/moviments`, open the menu on one row, apply a category with "Recorda-ho" unticked, and confirm the other rows of that merchant did not change. Repeat ticked, on a merchant whose pending rows have no category, and confirm those pending rows take it and an already-categorised row does not.
