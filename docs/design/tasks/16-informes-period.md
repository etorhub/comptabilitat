# 16. Informes counts complete months

Status: ready
Depends: none
Touches: src/routes/analytics/, src/services/reports.ts
Screen: Informes

Artboard: `reference/desktop/Informes.dc.html`, the period and the month chart. Story: `SCREENS.md` §5.

## Do

Presets: 3 mesos, 12 mesos, Aquest any, Tria. "12 mesos" is exactly twelve complete months. The current month is marked "en curs" and left out of every total. A custom range replaces the preset. The period is stated in words. Four figures: Ingressos, Despeses split into fixed and variable, Estalvi (the monthly average) and Taxa d'estalvi. Resultat is not one of them. "Mes a mes" draws income, fixed spending, variable spending and savings, with a 2 px `--surface` gap. Income uses `--chart-income`. No hex in the markup. Drop `legacy` on this page so the dark checks are visible. Other pages keep it.

## Do not

Do not build the Categories tab (task 40). Do not draw the transfer note (task 17) or the etiquetes cards (task 18). Exporta stays secondary.

## Done when

- The four figures are Ingressos, Despeses (fixed and variable), Estalvi and Taxa d'estalvi.
- "12 mesos" shows twelve complete months, and the current month is out of the totals.
- A custom range replaces the preset.
- The month bars use the tokens above.

## Verify

On `/e/pardals/informes`, choose 12 mesos and count the bars. Confirm the current month is labelled "en curs" and is absent from the four figures. Pick a custom range and confirm the preset is gone.
