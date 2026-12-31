# 50. Inici is above the espais

Status: done
Depends: 19, 20, 49
Touches: src/routes/home/, src/routes/analytics/, src/routes/auth/, src/components/layout.ts
Screen: Inici

Asked for by Etor on 31 December 2026: Inici is the "Comptabilitat" button at the top left, not a section inside an espai. There is no artboard.

## Do

`/` is Inici: the espais with balance and status, and what is pending across them. The brand links to it. Outside an espai the menu lists the espais. Each espai opens on Resum, at the `/e/:espai` it already had, with only its own figures. Signing in goes to Inici.

## Do not

Do not add up the balances of different espais. Do not show an espai the person cannot open. Do not change any `/e/:espai` address.

## Done when

- Inici is reached from the brand on a wide window and from the phone menu, and it is in no espai's menu.
- Resum names no other espai.
- Whoever has no espai still lands on "Encara no tens cap espai".

## Verify

As `demo@exemple.cat` and as `parella@exemple.cat`, on a wide window and at 390 px.
