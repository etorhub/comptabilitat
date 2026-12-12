# 20. Inici uses the same figures as Previsió and Informes

Status: ready
Depends: 13, 16, 17, 19
Touches: src/routes/analytics/, src/services/forecast.ts, src/services/reports.ts
Screen: Inici

Story: `SCREENS.md` §4, the forecast block and "Desembre, fins avui".

## Do

Saldo previst on Inici shows 30 / 90 dies, "Obre" (to Previsió), the answer sentence, the chart, today's balance, the low point, the next payday and the 90-day figure. Those figures match Previsió. "Desembre, fins avui" is spent so far against the monthly average, fixed and variable, the top categories and "3 més". It excludes transfers and matches Informes for the same period. "Propers rebuts" uses the same bills as Previsió. The chart follows task 14's token rules.

## Do not

Do not recompute a second forecast. Read what Previsió and Informes already show.

## Done when

- "Obre" opens Previsió.
- The forecast figures match Previsió for the same horizon.
- The month's spending excludes transfers and matches Informes.
- The chart uses the same tokens as Previsió.

## Verify

Put Inici and Previsió side by side for 90 dies. The sentence, the low point and the 90-day figure match. The month's spending matches Informes for the current month.
