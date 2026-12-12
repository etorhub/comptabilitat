# 15. Recurrents

Status: ready
Depends: 14
Touches: src/routes/recurring/, src/services/recurring.ts, src/services/forecast.ts
Screen: Previsió

Artboard: `reference/desktop/Recurrents.dc.html`. Story: `SCREENS.md` §3, "Recurrents". Rules: `HANDOFF.md`, "Recurrents".

## Do

The tab shows the monthly sentence ("Cada mes entren … i en surten …"). A candidate says why it was found ("3 mesos seguits, cap al dia 5") and offers "És recurrent" and "No ho és". Confirmats list Moviment, Cada, Import, Proper, Últims 6, and the "Previsió" switch, with "Net cada mes" and "Afegeix-ne un". Discarded ones stay listed, collapsed, and are out of the forecast and of alerts. Accepting a candidate moves it to Confirmats and into the forecast on its own date. Turning the switch off removes it from the forecast at once. The detail panel covers frequency, the day and its margin, the expected amount (Fix, Mitjana, L'últim), the last charges with their lateness ("3 dies tard"), "Pausa-ho" and "Ja no és recurrent". Últims 6 marks a late charge the same way. "Avisa'm" is two checks: the bill has not arrived 3 days later, and the amount changes by more than 20%. Switch tracks stay visible in dark mode, with a white knob. Drop `legacy` on this page so that check is visible. Other pages keep it.

## Do not

Do not change when alert mail is sent. Discarded series raise no alerts. Do not recategorise movements.

## Done when

- The switch removes that series from the forecast immediately.
- A discarded series is out of the forecast and raises no alert.
- "És recurrent" moves the candidate to Confirmats and into the forecast on its date.
- Confirmats shows the last six charges, and "Afegeix-ne un" creates a series.
- "Avisa'm" covers a bill 3 days late and an amount more than 20% off.
- The detail panel saves frequency, amount mode, and pause.
- Both switch tracks are visible in dark mode.

## Verify

On `/e/pardals/previsio/recurrents`, turn a switch off and reload Previsió: the bill is gone. Accept a candidate and confirm it appears on its date. Discard one and confirm no new alert is created for it.
