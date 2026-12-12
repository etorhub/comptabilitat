# 08. A review decision can cover other espais

Status: needs-decision
Depends: 05
Touches: src/routes/transactions/, src/services/categorization.ts
Screen: Per revisar

Story: `SCREENS.md` §1, "Aplica-ho també…".

## Do

The panel gains an unticked checkbox, "Aplica-ho també a {the other espais this person can write to}". Unticked, the rule stays in this espai. Ticked, the same merchant rule is written in each named espai, and only for pending movements there. The panel's sentence includes those espais when the box is ticked.

## Do not

Do not tick it by default. Do not rewrite a movement that already has a category, in any espai. Do not apply it to an espai the person cannot access. A viewer who cannot edit does not see the checkbox.

## Done when

- The checkbox starts unticked, and an unticked accept stays in this espai.
- Ticked, the rule reaches only the espais named on the control, and only their pending movements.
- The panel's sentence matches that.

## Verify

As `demo@exemple.cat`, accept a Pardals merchant with the box unticked and confirm Personal did not change. Repeat ticked, on a merchant that also has pending movements in an espai you can edit, and confirm those pending rows changed and a categorised row did not.
