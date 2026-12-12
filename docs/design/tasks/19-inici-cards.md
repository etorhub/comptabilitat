# 19. Inici shows every espai you can open

Status: ready
Depends: none
Touches: src/routes/analytics/, src/routes/home/, src/services/balances.ts
Screen: Inici

Artboard: `reference/desktop/Inici.dc.html`, except the forecast and the month figures (task 20). Story: `SCREENS.md` §4.

## Do

The page opens with the date, a greeting and the sync time. One card per espai the person can access: balance, status ("Tot revisat", "7 per revisar", "Risc {date}"), the current one marked "Ara mateix". Dots show their ring. Drop `legacy` on this page so the ring is visible in dark. Other pages keep it. "Pendent a tots els espais" names the espai and links into it, with one action. "Últims moviments" shows three, then "Tots". Nothing on this page is from an espai the person cannot access.

## Do not

Do not draw the forecast chart or the month's spending (task 20). Do not compare espais the person cannot open. A card links into that espai, and the shell follows.

## Done when

- The cards are exactly the espais this person can access, with their balances.
- A pending item names its espai and links there.
- Dots show their ring in dark mode.

## Verify

As `demo@exemple.cat`, the three espais appear. As `parella@exemple.cat`, only Pardals does. A pending item on another espai opens that espai.
