# 21. One alert per situation

Status: ready
Depends: none
Touches: src/routes/alerts/, src/services/alerts.ts
Screen: Avisos

Artboard: `reference/desktop/Avisos.dc.html`. Story: `SCREENS.md` §6.

## Do

Avisos is the inbox. The subtitle is "Un avís per situació. Si canvia, s'actualitza; no se'n crea un altre." Tabs: Pendents, Tots, Descartats, and "Configura". A changed forecast updates the existing alert and its history line. An overdraft names the bill that takes the balance under the threshold. A changed amount offers two answers, "És el nou import" and "És puntual", and no separate dismiss; "És el nou import" updates the recurrent and the forecast, and "És puntual" does not. Every other alert has one contextual action plus dismiss. Missing bills group into one alert per espai, with "Ja ha arribat…", a menu ("Ja no és recurrent", "Espera una setmana més") and "Descarta'ls tots". Severity uses an icon as well as colour, and an informational alert stays calm rather than sharing the attention red. Opening an alert marks it read. Beside the list: "Com t'avisem" describes the schedule that already exists, and "Resolts aquesta setmana". Pills stay readable on their soft fills in dark mode. Drop `legacy` on this page so those checks are visible. Other pages keep it.

## Do not

Do not change when mail goes out, the dedup key, or the hourly and daily jobs. "Com t'avisem" describes `docs/operacio.md`; it does not invent a schedule. Do not change who sees this page (task 00).

## Done when

- A changed forecast updates one alert and its history, and does not create a second.
- Missing bills are one alert per espai.
- An overdraft names the bill that crosses the threshold.
- A changed amount has the two answers and no dismiss. Every other alert has one action plus dismiss.
- "És el nou import" updates the recurrent and the forecast.
- Severity is not colour alone.
- The schedule in `docs/operacio.md` is unchanged.

## Verify

Trigger a second overdraft check for an espai that already has one. The same alert gains a history line. Grouped missing bills are one card. Read "Com t'avisem" against `docs/operacio.md`.
