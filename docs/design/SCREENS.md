# Screens: what changed, and why

An addition to `HANDOFF.md`. One section per screen: what was wrong, and what the redesign does instead. The work is the queue in [`tasks/README.md`](tasks/README.md). This file is not a list of assignments. A session takes the next task.

Light is built. Dark mode is on; pages that still use the old classes stay light via `legacy`. A task that drops `legacy` carries that slice's dark checks.

Boards are under `reference/`. Data on them is illustrative.

## Across the whole app

These hold on every screen. The task that closes each one is in the queue; the ones with no task of their own are kept by every task that draws a screen.

- **Scope is visible.** Everything under the espai switcher belongs to that espai. Administració is its own mode (section 8). Tasks 19 and 27.
- **Transfers between own accounts** stay out of income and expense totals, with a visible note of how much was left out. Tasks 17 and 20.
- **The espai colour** drives interaction and identity only. Money, data and state use fixed tokens.
- **Width.** Content max-width about 1,200 px; inputs sized to what they hold; wide screens get a detail panel instead of whitespace.
- **Money** goes through one component: `−13,72 €` in ink, `+2.150,00 €` in green, `0,00 €` muted, true minus sign, tabular figures, `≈` for estimates.
- **Dates.** Lists "10 des.", chart ticks "des.", headings "Dijous, 10 de desembre", alerts "fa 2 dies". No ISO dates anywhere a person reads.
- **Answers before tables.** Each screen opens with the sentence it exists to say, then the detail. Tasks 04, 13 and 19.
- **One-line subtitles.** Longer explanations live in empty states and help.
- **One filled button per view.** Everything else is outlined or ghost.
- **Catalan accents** everywhere. Task [`36-accents.md`](tasks/36-accents.md), last.

**Dark, everywhere:** boards are drawn in light only, and the tokens give the dark version; no hard-coded colours (charts paint with `style="fill: var(--…)"`); colour dots show their `--dot-ring`; nothing uses pure black or white.

---

## 0. Shell and sidebar

`reference/shared/Sidebar.dc.html` · every route

**Was.** The sidebar changed shape on Connexions bancàries, Tasques and Usuaris: the main navigation disappeared and only Administració was left, yet the espai selector stayed. Admin pages turned teal while the selector still said Personal. Espais looked alike: the selector was a plain select with no colour or balance.

**Now.**
- Espai mode: the mark and "Comptabilitat"; the espai switcher (colour dot, name, account and balance); "Cerca ⌘K"; Inici, Moviments (pending count), Previsió, Informes, Avisos (alert count); an "Espai" group with Configuració for whoever has "Pot configurar" in that espai; the person at the foot (name, role) and, beside them, Administració as an icon for admins. The xat was removed in #41.
- Admin mode: "Torna a {espai}" at the top, "Administració · Afecta tota la instal·lació, no un espai.", then Accés, Bancs, Tasques. Neutral ink accent, no espai switcher.
- Old URLs redirect (301) to the routes in `HANDOFF.md`.

The sidebar, the admin mode and the redirects are in the code. Every member of an espai sees Avisos, and Configuració follows the role ([`00-who-sees-avisos.md`](tasks/00-who-sees-avisos.md)). The search palette is in the code too ([`43-search-palette.md`](tasks/43-search-palette.md)). The xat was removed in #41.

## 1. Per revisar

`/e/:espai/moviments?vista=revisar` · `reference/desktop/Revisio.dc.html` · phone: section 11

**Was.** Every select started at "— tria una categoria —", hiding the model's proposal. Confirming applied to the whole merchant, but the queue listed transactions, so Condis 581 appeared twice. 183 px per decision: seven items took two screens. Raw bank strings were the titles, shown twice. "Confirma" in the espai colour repeated seven times down the page.

**Now.**
- A view of Moviments (tab "Per revisar" with its count), not a page of its own.
- The answer first: "7 moviments de 6 comerços esperen categoria", plus one line: what you confirm applies to the whole merchant within this espai. Nothing proposes a category.
- One row per merchant (about 64 px): initial, clean name, count and date range ("2 moviments · 16–28 nov."), raw bank text as secondary metadata, the proposal pre-selected, two alternatives (1, 2), "Una altra…" (opens the category menu), the total, "Accepta".
- Only the focused row's "Accepta ↵" is filled.
- A merchant with no proposal says "Sense proposta: tria'n una" and offers "Tria…".
- "Accepta les 5 propostes" and progress ("0 de 6 comerços") above the list.
- A side panel, "Si acceptes", says what the decision will do before it's made: "Condis 581 → Alimentació › Supermercat · S'aplica als 2 moviments pendents i a tots els que arribin d'aquest comerç a Pardals." The merchant's display name can be edited there ("Es mostrarà així a tot arreu"). "Aplica-ho també a Personal i Calella" is an unticked checkbox.
- Shortcuts, listed in the panel: J/K next and previous, ↵ accept, 1–2 alternative, E another category, S skip.

Tasks, in order: [`03-review-one-merchant.md`](tasks/03-review-one-merchant.md), [`04-review-sentence.md`](tasks/04-review-sentence.md), [`05-review-panel.md`](tasks/05-review-panel.md), [`06-review-keys.md`](tasks/06-review-keys.md), [`07-review-accept-all.md`](tasks/07-review-accept-all.md), [`08-review-other-espais.md`](tasks/08-review-other-espais.md). The menu they open is [`02-category-menu.md`](tasks/02-category-menu.md).

## 2. Moviments

`/e/:espai/moviments` · `reference/desktop/Moviments.dc.html` · phone: section 11

**Was.** Concepte and Comerç repeated the same text in almost every row. A "+" tag box and a pencil on every row: two hooks per line, all the time. No filters; "Cerca" sat 2,000 px from the table and CSV export was the most prominent control. The date repeated on every row. "recurrent" (a system flag) and "transferència" (a type) looked like the person's own tags.

**Now.**
- Tabs: Tots (count), Per revisar (count), Transferències (count).
- Transferències (`reference/desktop/MovimentsTransferencies.dc.html`) starts in January and has its own lists. "Entre els teus comptes" is one line a pair, out of the totals, and opens both sides and why it does not count. "A altres persones" and "D'altres persones" are ordinary movements. An account in an espai the person cannot open is "Un altre compte", with no name.
- Filter bar: period ("Desembre 2026"), Categoria, Comerç, Compte, Etiqueta, Import. "Exporta" is a secondary button in the header.
- A summary line: "13 moviments · −719,74 €". Tots lists the paired transfers, with the Traspàs badge, and the sums include them, so the list can be held against the bank (decided 2026-12-31). "Amaga els traspassos" leaves them out, and the links from Informes and Cerca open the list that way.
- Grouped by day, with the day's total in the group heading.
- One column per moviment: initial, clean merchant name, account (or card ·1234), system flags as badges (Recurrent, Transferència), the category chip, the amount. The category chip is the edit target; tags always show, on the same line as the badges, and the bank's text is cut before them. Notes appear on hover.
- "Mostra novembre" loads the previous month.
- Wide screens: a detail panel (`hx-get`), with merchant, date, account and amount; Categoria, Etiquetes ("Afegeix"), Nota; the rule in words ("Tots els moviments d'Amazon EU SARL van a Electrònica, en aquest espai." · "Canvia la regla"); the bank's own data (Concepte, masked IBAN); and three actions: "Divideix en parts", "És una transferència entre comptes", "Deixa'l fora dels informes".
- Multi-select uses `BulkBar` from the design system ("3 seleccionats", total, Categoria). It isn't drawn on this board.

Tasks: [`09-moviments-rows.md`](tasks/09-moviments-rows.md), [`10-moviments-filters.md`](tasks/10-moviments-filters.md), [`11-moviments-detail.md`](tasks/11-moviments-detail.md), [`12-moviments-chip.md`](tasks/12-moviments-chip.md). [`41-moviments-transfers-view.md`](tasks/41-moviments-transfers-view.md). Designed, waiting for its migration: "Divideix en parts" ([`42-split-dialog.md`](tasks/42-split-dialog.md)). Waiting on a rule: marking a transfer by hand ([`45-mark-a-transfer.md`](tasks/45-mark-a-transfer.md)).

## 3. Previsió and Recurrents

`/e/:espai/previsio`, `/e/:espai/previsio/recurrents` · `reference/desktop/Previsio.dc.html`, `Recurrents.dc.html` · phone: section 11

**Was.** "Esperat" ran flat between bills, ignoring day-to-day spending (about 450 € a month of variables), so the forecast was optimistic. The legend listed Optimista and Pessimista, but neither line was drawn. "Llindar de descobert 0,00 €" was a headline figure, though it's a setting. No "today" marker; the threshold was labelled only "L"; ISO dates on the axis. The real line started around −600 € on 11 September.

**Now: Saldo previst.**
- Horizon 30 / 90 / 180 dies; tabs Saldo previst and Recurrents (count).
- The answer first: "Arribes a la nòmina del 10 de gener amb uns 2.390 € de marge.", then how: confirmed recurrents plus habitual spending, "uns 15 € al dia".
- Four figures: Saldo d'avui (with the account), Punt més baix ("9 gen., el dia abans de cobrar"), Propera nòmina ("d'aquí a 31 dies"), D'aquí a 90 dies (≈ figure and its range).
- The chart: real line, forecast dashed, a band from "només rebuts" to "despesa alta", bill markers, the threshold labelled "Llindar", an "Avui" line, month ticks.
- "Propers rebuts" by month, with the category beside each name (under it when both do not fit), the forecast balance after each one, and "Gestiona els recurrents". Pointing at a bill shows its day on the chart, and the chart's tooltip names the bills of the day and marks their rows. On a tall enough desktop window the chart stays in sight while the list scrolls.
- "Com es calcula": today's balance + confirmed bills − habitual spending = the 90-day figure. Habitual spending is the daily average of non-recurring moviments over the last 12 months; the range runs from no variable spending to 25 € a day.
- The threshold as a setting line: "Llindar de descobert: 0 € · T'avisem si la previsió hi baixa · Canvia".

**Now: Recurrents.**
- A summary sentence: "Cada mes entren +2.150,00 € i en surten −447,38 € que ja saps que vindran."
- "Sembla recurrent": candidates found by the nightly analysis ("3 mesos seguits, cap al dia 5"), each with "És recurrent" / "No ho és".
- "Confirmats": Moviment, Cada, Import, Proper, Últims 6, and a "Previsió" switch per row ("Inclou … a la previsió"); "Net cada mes" at the foot; "Afegeix-ne un", which searches the movements and fills the form from the one that is picked, or takes it written by hand. A recurrent follows every charge of its merchant or only those of a similar amount ("Segueix" in the panel); a second one of the same merchant is always by amount.
- Discarded ones collapsed: "2 descartats: no entren a la previsió ni generen avisos. Mostra'ls".
- A detail panel per recurrent: frequency, day with a margin ("cap al 12, amb marge de 3 dies"), expected amount (Fix · Mitjana · L'últim), "Avisa'm" (if it hasn't arrived 3 days later; if the amount changes by more than 20 %), the last charges with lateness, "Pausa-ho", "Ja no és recurrent".

Tasks: [`13-forecast-sentence.md`](tasks/13-forecast-sentence.md), [`14-forecast-chart.md`](tasks/14-forecast-chart.md), [`15-recurrents.md`](tasks/15-recurrents.md).

## 4. Inici, and the Resum of each espai

`/` and `/e/:espai` · `reference/desktop/Inici.dc.html` · phone: section 11

**Was.** One page per espai that also showed the others. On 31 December 2026 Etor asked for Inici to be the "Comptabilitat" button at the top left, outside any espai, so the page was split in two. The drawing is the old one page.

**Now: Inici.** Above the espais, reached from the brand. The menu there is the list of espais.
- Date and greeting.
- One card per espai the person can see: balance and status ("Tot revisat", "7 per revisar", "Risc 22 des.").
- "Pendent a tots els espais": each item names its espai and has one action ("Revisa", "Mira").

**Now: Resum.** The first section of each espai, and only what is in it.
- Sync time ("Sincronitzat avui a les 06:30").
- Saldo previst: 30 / 90 dies, "Obre", the answer sentence, the chart, today's balance, low point, next payday and the 90-day figure.
- "Desembre, fins avui": spent so far against the monthly average, fixed and variable, the top categories and "3 més".
- "Últims moviments" (three) and "Tots".
- "Propers rebuts".

Tasks: [`50-inici-above.md`](tasks/50-inici-above.md), after [`19-inici-cards.md`](tasks/19-inici-cards.md) and [`20-inici-figures.md`](tasks/20-inici-figures.md).

## 5. Informes and Etiquetes

`/e/:espai/informes` (`?tab=etiquetes`) · `reference/desktop/Informes.dc.html`, `InformesEtiquetes.dc.html`

**Was.** Transfers between own accounts counted as spending ("Traspas Entre Comptes" was the eighth biggest item). "Mesos: 12" drew 13 bars and conflicted with Des de / Fins a. December was plotted like a full month, so the Resultat line dived below zero. Two breakdowns (by merchant and by category) sat far apart. In Etiquetes, Ingressos was 0,00 € in every row and Net was just −Despeses; tags used as projects were shown as a ledger; a "spotify" tag duplicated a merchant.

**Now: Resum.**
- Presets 3 mesos / 12 mesos / Aquest any / Tria; "Exporta".
- Tabs Resum, Categories, Etiquetes.
- The period in words: "Des. 2025 – nov. 2026 · 12 mesos complets. Desembre, en curs, no entra als totals."
- The transfers note: "400,00 € de traspassos entre els teus comptes, fora dels totals. Mostra'ls".
- Four figures: Ingressos, Despeses (fixed and variable), Estalvi (monthly average), Taxa d'estalvi.
- "Mes a mes": income, fixed and variable spending, savings.
- "On va la despesa", one module with a Categoria / Comerç toggle: Categoria, Part, Import, %, Moviments, and a total row.

**Now: Categories** (`reference/desktop/InformesCategories.dc.html`).
- Answers what changed, not how the total splits: Resum has that. The sentence names the category that grew the most.
- One row per category: small bars on their own scale, monthly average, change and total. Despeses or Ingressos.
- The change is against a period as long, right before; "Aquest any" takes the same months of last year. When the history does not reach that far there is no comparison, and the page says so.
- A panel for one category: its months with the earlier average as a line, its subcategories, a link to Moviments. A phone shows the list, or the category it opens.

**Now: Etiquetes.**
- "4 etiquetes sumen 26.393,81 € de despesa"; one line on what a tag is; "Gestiona les etiquetes" goes to Configuració.
- One card per tag: name, moviment count and period, total, monthly bars, the top two categories plus Altres, "Veure els N moviments".
- A tag whose moviments all come from one merchant gets a suggestion: "Per seguir un comerç no cal una etiqueta: el filtre Comerç ho fa sol." · "Filtra per …" · "Treu l'etiqueta" · "Mantén-la".

Tasks: [`16-informes-period.md`](tasks/16-informes-period.md), [`17-informes-transfers.md`](tasks/17-informes-transfers.md), [`18-informes-breakdown.md`](tasks/18-informes-breakdown.md), [`40-informes-categories.md`](tasks/40-informes-categories.md).

## 6. Avisos

`/e/:espai/avisos` · `reference/desktop/Avisos.dc.html`

**Was.** Under Configuració, though it's an inbox you act on. The same overdraft was reported three days running ("d'aquí a 18, 42, 81 dies"). "Informatiu" and "Atenció" shared the same red chip, and the informational ones got the brighter border. Two buttons on every alert. Five "no ha arribat el rebut previst" alerts listed one by one.

**Now.**
- Top level, with a count in the sidebar. Subtitle: "Un avís per situació. Si canvia, s'actualitza; no se'n crea un altre."
- Pendents (count) · Tots · Descartats; "Configura".
- "Necessiten una decisió": the overdraft explains itself (which bill takes the balance below the threshold) and shows its history ("Detectat el 9 de nov. · actualitzat avui · abans deia d'aquí a 81 dies, 42 dies, 18 dies") with one action, "Veure la previsió". A changed amount offers two answers: "És el nou import" / "És puntual".
- Missing bills grouped in one alert ("5 moviments previstos no han arribat"), each row with "Ja ha arribat…", a menu ("Ja no és recurrent", "Espera una setmana més") and "Descarta'ls tots".
- Beside the list: "Com t'avisem" (daily summary at 08:00, overdraft check every hour, e-mail to N people, "Canvia-ho") and "Resolts aquesta setmana".
- Severity through icon and colour; information stays calm. Opening an alert marks it as read.

Task: [`21-avisos.md`](tasks/21-avisos.md). The sidebar count is [`01-sidebar-counts.md`](tasks/01-sidebar-counts.md). How and when alerts are sent does not change.

## 7. Configuració

`/e/:espai/configuracio` · `reference/desktop/Configuracio.dc.html`

**Was.** Espai: inputs 2,200 px wide; alert recipients as comma-separated free text; the espai's own accounts not listed. Categories: about 80 buttons ("Reanomena" and "Esborra" on every row); "sistema" on every row; empty subcategories dominated, and a parent with one child repeated its totals; the add form was always on top. Etiquetes: shown as a ledger.

**Now.**
- One page: "Configuració de {espai} · Tot el que hi ha aquí només afecta aquest espai." Sections General, Avisos, Comptes, Membres, Categories, Etiquetes. "Els canvis es desen sols."
- General: Nom; Color (swatches and "Personalitzat", with a live preview of a button, a chip and a nav item, and the note that a colour too light for white text gets a darker version on buttons); Descripció.
- Avisos: Llindar de descobert (a small € field; for a credit line, the limit as a negative number) and Qui els rep (chips, by name for a member; the members who do not get them yet are offered below, and any other e-mail can be typed; with nobody, alerts go to the installation's general recipients).
- Comptes: read-only (bank, masked IBAN, balance), "Gestiona a Administració".
- Membres: people and their role, "Gestiona l'accés".
- Categories: Despeses / Ingressos; "Mostra les buides (14)"; "Nova categoria"; Categoria, Moviments, Total; parents aggregate their children; empties collapsed into one line; "Pròpia" marks only categories the person created; click a name to rename; deleting a category with moviments asks where to move them. Creating also happens inline in the category menu (section 9).
- Etiquetes: an empty state that explains tags and links to Moviments.

Tasks: [`22-config-general.md`](tasks/22-config-general.md), [`23-config-alerts.md`](tasks/23-config-alerts.md), [`24-config-categories.md`](tasks/24-config-categories.md), [`25-config-tags.md`](tasks/25-config-tags.md), [`26-config-accounts-members.md`](tasks/26-config-accounts-members.md). The colour warning is part of task 22 even though the board does not draw it.

## 8. Administració

`/administracio`, `/administracio/bancs`, `/administracio/tasques` · `reference/desktop/Administracio.dc.html`, `AdministracioEsborra.dc.html` · phone: `reference/mobile/MAcces.dc.html`, `MBancs.dc.html`

**Was.** Entering admin pages changed the sidebar. Usuaris: every user was a fully expanded form; two users filled two screens, with the same sentence repeated for each. Connexions bancàries: "Espai del compte Compte Calella" (a doubled word) above full-width selects; consent expiry as plain text. Tasques: three overlapping lists and an empty "Engegar" heading; every task read "Mai" even after an import; developer copy ("bun run jobs") in the subtitle.

**Now.**
- Its own mode (section 0), ink accent. Subtitle: "Afecta tota la instal·lació. Ser administrador no dona accés a cap espai: l'accés es concedeix espai per espai."
- Accés als espais: a matrix of people × espais (Sense accés · Pot veure · Pot classificar · Pot configurar), with what each role can do above it; who administers the installation is a pill under their name; "Convida algú"; name, password and deactivation in each person's menu. Below 1100 px each person is a block with the espais inside, and nothing scrolls sideways.
- Connexions bancàries: one card per bank with status, last import and the consent countdown ("fins al 28 feb. · 80 dies"); "Sincronitza", "Renova el consentiment"; a compact accounts table (Compte with its IBAN, Saldo, Espai); "Connecta un banc". "Esborra" on each card, or several marked at once; the question says that the movements stay. Setting Enable Banking up is four steps on one board, `reference/desktop/EnableBanking.dc.html`, the same as `docs/enable-banking.md`; there is no wizard, and no page for it in the app.
- Tasques programades: one table (Tasca, Horari, Darrera execució, Estat, Executa); manual runs recorded in the same history; "Cap error en 24 h"; the command moves to a details line.

Tasks: [`27-admin-access.md`](tasks/27-admin-access.md), [`28-admin-banks.md`](tasks/28-admin-banks.md), [`29-admin-jobs.md`](tasks/29-admin-jobs.md), [`46-admin-delete-banks.md`](tasks/46-admin-delete-banks.md). The ink accent is the shell's; these tasks do not recolour it.

## 9. Category menu

`reference/shared/CategoryMenu.dc.html` · phone: `reference/mobile/MCategoria.dc.html` · rules in `HANDOFF.md`

Task: [`02-category-menu.md`](tasks/02-category-menu.md), on the desktop control Moviments already has. The phone sheet is [`34-phone-review.md`](tasks/34-phone-review.md). The chip on the redesigned row is [`12-moviments-chip.md`](tasks/12-moviments-chip.md).

## 10. Xat panel

Removed in #41. The panel, the page and the shortcut are gone. Do not build them. Classification and the written reports stay; they are not the chat. `reference/desktop/XatPanel.dc.html` is the old drawing.

## 11. Phone

`reference/mobile/` · `reference/shared/MTabBar.dc.html`

**Was.** Not covered by the screenshots. The Architecture board's decision: four jobs get a tab, the rest lives under Més. That was built, and then replaced.

**Now.**
- The menu is the sidebar, hidden behind the button at the top left. Etor replaced the tab bar and Més with it on 31 December 2026, so `MTabBar` is the old drawing. Every section, the espais with balance and pending count, Administració (admins), the person, Aparença and signing out are in it. A dot on the button says something waits: movements to review or alerts.
- Every page has the same bar on top, which stays while scrolling: the menu button, the section, and the espai in a pill of its colour, which opens the menu too. The bar is part of the page until it scrolls, and then it gets a line. Cerca is in the menu. The page does not repeat its title under it, unless it is an inner page whose title says more ("Tria què segueixes").
- Inici: the greeting, the espais with balance and status, and what is pending across them. The pill says "Tots els espais".
- Resum: the espai's balance, the answer sentence, a small forecast chart and "Veure la previsió", and the month's spending.
- Moviments: horizontally scrolling filter chips (period, Categoria, Compte, Etiqueta); day groups headed "Avui", "Ahir", then dates.
- Revisa: one merchant at a time ("Pardals · comerç 1 de 6", "Salta"), its moviments, the proposal as the main button, two alternatives, "Una altra categoria", and the note of what it reaches.
- Previsió: 30 d / 90 d / 180 d, the answer, the chart, four figures, upcoming bills with the balance after each.

Tasks: [`49-phone-menu.md`](tasks/49-phone-menu.md) for the menu and the bar, which replace [`30-phone-tabs.md`](tasks/30-phone-tabs.md), [`31-phone-more.md`](tasks/31-phone-more.md), [`32-phone-inici.md`](tasks/32-phone-inici.md), [`33-phone-moviments.md`](tasks/33-phone-moviments.md), [`34-phone-review.md`](tasks/34-phone-review.md), [`35-phone-forecast.md`](tasks/35-phone-forecast.md), and the remaining screens at 390 px in [`37-phone-rest.md`](tasks/37-phone-rest.md). The login page is not designed ([`44-login.md`](tasks/44-login.md)).

## 12. Subministraments

`/e/<codi>/subministraments` · boards: the page "Subministraments" of the canvas, on desktop and phone. They are not in `reference/`.

**Was.** Not there. The electricity bill was one more line in Recurrents, compared only with the one before.

**Now.** Each bill beside its own a year before, in euros and in consumption; the next ones, with their margin; the consumption typed by hand, and why a bill went up.

Tasks: [`47-subministraments.md`](tasks/47-subministraments.md), [`48-subministraments-forecast-alert.md`](tasks/48-subministraments-forecast-alert.md).
