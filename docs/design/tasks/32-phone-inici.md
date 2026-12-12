# 32. Inici on a phone

Status: ready
Depends: 19, 20, 30
Touches: src/routes/analytics/, src/components/layout.ts
Screen: Phone

Story: `SCREENS.md` §11, Inici.

## Do

At 390 px, Inici shows this espai's balance, the answer sentence, a small forecast chart and "Veure la previsió", what is pending across espais, and the month's spending. No horizontal scroll. The chart follows task 14's tokens. Same server components as the desktop page; only the layout changes.

## Do not

Do not recompute the figures. Do not add a column that only the phone has.

## Done when

- The phone page matches the desktop figures for balance, forecast and the month.
- There is no horizontal scroll at 390 px.
- "Veure la previsió" opens Previsió.

## Verify

At 390 px, compare the sentence and the balance with the desktop Inici. Nothing scrolls sideways.
