# 14. The forecast chart

Status: ready
Depends: 13
Touches: src/routes/analytics/, src/services/forecast.ts, public/grafics.js
Screen: Previsió

Story: `SCREENS.md` §3, the chart.

## Do

The chart draws the real line, the forecast dashed, and a band from "només rebuts" to "despesa alta". The high edge is the 25 € a day from task 13, not a second guess. Bill markers, the threshold labelled "Llindar", an "Avui" line, month ticks. The legend lists only what is drawn. History starts at the true opening balance. Colours: real `--ink`, forecast `--chart-forecast`, threshold dashed `--neg`, "Avui" `--ink-4`, axis `--ink-3`. No hex colours in the markup; the chart reads the tokens, as `grafics.js` already does. Drop `legacy` on this page so the dark tokens show. Other pages keep it.

## Do not

Do not draw an optimistic or a pessimistic series. Do not change the sentence task 13 owns, except to keep it in agreement with this chart.

## Done when

- The band is drawn, and the legend matches the series.
- The real line starts at the opening balance.
- The colours above come from the tokens.

## Verify

On Previsió, compare the start of the real line with the earliest balance, and the band with the legend. Toggle dark mode and confirm the lines follow the tokens.
