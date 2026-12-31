# 48. Subministraments in Previsió, and its alert

Status: ready
Depends: 47
Touches: src/services/forecast.ts, src/services/recurring.ts, src/services/utilities.ts, src/db/schema/enums.ts, docs/operacio.md
Screen: Previsió

Approved on 31 December 2026 with task 47, including the change to the alerts.

## Do

In Previsió, the bills of a followed utility take the amount and the day of Subministraments instead of the ones of their recurring series.

A new alert when a bill goes over what was expected by more than the percentage of that utility (25 % unless changed) and by more than 15 €. It goes in the 08:00 digest and is never urgent. There is one per utility, and it is resolved when the next bill is normal or the bill is marked "És puntual". In followed categories it replaces the alert of a changed amount.

## Do not

Do not change when mail goes out, nor the alert of a bill that has not arrived. No migration: the type of an alert is text.

## Done when

- Nothing counts twice in Previsió, the usual daily spending included.
- 20 % over gives no alert. 29 % and 19 € over gives one, once. 40 % over but only 6 € gives none.

## Verify

`/e/pardals/previsio` and `/e/pardals/avisos`, signed in as the demo user.
