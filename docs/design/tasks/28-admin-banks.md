# 28. Bank cards and the consent countdown

Status: ready
Depends: none
Touches: src/routes/connections/, src/services/consent.ts, src/services/alerts.ts
Screen: Administració

Story: `SCREENS.md` §8, Connexions. Route: `/administracio/bancs`.

## Do

One card per bank: status, last import, and the consent countdown ("fins al {date} · {n} dies"). From 15 days the countdown is a warning and an alert is raised. "Sincronitza" and "Renova el consentiment". A compact accounts table: Compte, masked IBAN, Saldo, Espai. "Connecta un banc".

## Do not

Do not show a full IBAN or `accounts.raw`. Do not log the Enable Banking key. Do not change the consent flow's CSRF exception.

## Done when

- Each bank shows status, last import and the countdown.
- At 15 days or fewer the countdown is a warning and an alert exists.
- A sync from the card appears in the task history (the history UI is task 29; the run has to be recorded either way).

## Verify

On `/administracio/bancs`, read a card against the account's consent date. If one is inside 15 days, the warning and the alert are both there. Start a sync and find the run recorded.
