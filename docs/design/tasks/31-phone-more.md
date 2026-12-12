# 31. Més

Status: ready
Depends: 30
Touches: src/components/layout.ts
Screen: Phone

Story: `SCREENS.md` §11, Més.

## Do

Més lists the espais this person can open, each with its balance and pending count, then Informes, Avisos, "Configuració de {espai}", Administració for administrators, the person, Aparença, and "Surt". Who sees Avisos, Configuració and Administració stays as it is until task 00 says otherwise.

## Do not

Do not add the xat. Do not show an espai the person cannot access. Do not decide task 00.

## Done when

- Més shows only reachable espais, with balance and pending count.
- Aparença and "Surt" work.
- Administració is there for an administrator and absent otherwise.
- The links a member sees are the ones task 00 has not yet changed.

## Verify

At 390 px, open Més as `demo@exemple.cat` and as `parella@exemple.cat`. The espais differ. Sign out from Més.
