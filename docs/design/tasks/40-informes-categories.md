# 40. Informes, the Categories tab

Status: done
Depends: none
Touches: src/services/reports.ts, src/routes/analytics/
Screen: Informes

Artboards: `reference/desktop/InformesCategories.dc.html` and `reference/mobile/MInformesCategories.dc.html`. Approved on 30 December 2026.

## Do

The tab answers which categories changed. Each one has its months as small bars, its monthly average, the change against a period as long right before, and its total. Choosing one opens a panel with its months, its subcategories and a link to Moviments. The period and the downloads are those of Resum.

## Do not

Do not repeat the breakdown of task 18. Do not compare with a period the history does not cover: say that there is no comparison.

## Done when

- The averages, the changes and the totals add up to the total row.
- The period, Despeses or Ingressos, and the open category are in the address.
- At 390 px the list and the category are one screen each, with nothing to scroll sideways.

## Verify

`/e/personal/informes?tab=categories`, signed in as the demo user, with 3 mesos (which has a comparison) and 12 mesos (which has none).
