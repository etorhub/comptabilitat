# 35. Previsió on a phone

Status: ready
Depends: 15, 30
Touches: src/routes/analytics/, src/components/layout.ts
Screen: Phone

Story: `SCREENS.md` §11, Previsió.

## Do

At 390 px, Previsió shows 30 d / 90 d / 180 d, the answer, the chart, the four figures, and the upcoming bills with the balance after each. No horizontal scroll. The chart follows task 14. Same components as the desktop page.

## Do not

Do not recompute the forecast. Do not drop the Recurrents tab; it can sit under the figures.

## Done when

- The answer and the four figures match the desktop page.
- There is no horizontal scroll at 390 px.
- The chart uses the same tokens as task 14.

## Verify

At 390 px, compare the sentence and the low point with the desktop Previsió. Nothing scrolls sideways.
