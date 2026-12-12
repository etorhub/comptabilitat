# 13. The forecast says the margin

Status: ready
Depends: none
Touches: src/routes/analytics/, src/services/forecast.ts
Screen: Previsió

Artboard: `reference/desktop/Previsio.dc.html`. Story: `SCREENS.md` §3, "Saldo previst", except the chart (task 14).

## Do

Tabs: Saldo previst and Recurrents (with its count), and "Gestiona els recurrents". Horizon 30 / 90 / 180 dies. The page opens with the answer ("Arribes a la nòmina del {date} amb uns {amount} de marge.") and one line on how: confirmed recurrents plus habitual spending. Four figures: Saldo d'avui, Punt més baix, Propera nòmina, D'aquí a 90 dies with its range. The range runs from no variable spending to 25 € a day; task 14's band uses that same high edge. "Propers rebuts" lists the bills by month and the forecast balance after each. "Com es calcula" adds today's balance, the confirmed bills and habitual spending up to the 90-day figure exactly. Habitual spending is the daily average of non-recurring movements over the last 12 months. The threshold is a setting line, not a headline, and "Canvia" goes to Configuració. The selected horizon sits on `--surface-raised`. Drop `legacy` on this page. Other pages keep it.

## Do not

Do not redraw the chart (task 14) and do not restyle Recurrents (task 15). Confirmed recurrents enter on their own dates; the rest of spending enters as the daily average. Do not invent an optimistic and a pessimistic line.

## Done when

- The answer, the low point and the next payday name the same dates and amounts.
- "Com es calcula" adds up to the 90-day figure.
- Saldo previst and Recurrents are tabs, and Recurrents shows its count.
- The 90-day range runs from no variable spending to 25 € a day.
- The threshold is a setting line.
- The selected horizon uses `--surface-raised`.

## Verify

On `/e/pardals/previsio`, check the sentence against the four figures and against "Com es calcula". Switch the horizon and confirm the sentence follows.
