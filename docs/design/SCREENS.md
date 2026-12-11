# Screens: what changed, why, and when it's done

An addition to `HANDOFF.md`. One section per screen: what was wrong (from the canvas's Audit board), what the redesign does instead (from the Architecture board and the screen's board), a **Done when** checklist to review the running app against, and the **Dark** spots that break first.

Light is built, so use this to review it now and to check dark mode after phase 5b. It's meant to grow: tick the status table as each screen passes, and when a decision changes, edit its line here in the same PR, so this file stays true.

Boards are under `reference/`. Data on them is illustrative.

## Status

| Screen | Light | Dark | Notes |
| --- | --- | --- | --- |
| [0. Shell and sidebar](#0-shell-and-sidebar) | ☐ | ☑ | Avisos and Configuració only for installation admins — confirm before opening them to every member. Xat was removed in #41. Search palette not built. |
| [1. Per revisar](#1-per-revisar) | ☐ | ☐ | |
| [2. Moviments](#2-moviments) | ☐ | ☐ | Transferències view not designed |
| [3. Previsió and Recurrents](#3-previsió-and-recurrents) | ☐ | ☐ | |
| [4. Inici](#4-inici) | ☐ | ☐ | |
| [5. Informes and Etiquetes](#5-informes-and-etiquetes) | ☐ | ☐ | Categories tab not designed |
| [6. Avisos](#6-avisos) | ☐ | ☐ | |
| [7. Configuració](#7-configuració) | ☐ | ☐ | |
| [8. Administració](#8-administració) | ☐ | ☐ | |
| [9. Category menu](#9-category-menu) | ☐ | ☐ | |
| [10. Xat panel](#10-xat-panel) | ☐ | ☐ | |
| [11. Phone](#11-phone) | ☐ | ☐ | |

## Across the whole app

These hold on every screen; each section below assumes them.

- [ ] **Scope is visible.** Everything under the espai switcher belongs to that espai. Administració is its own mode (section 8); nothing changes shape or colour behind the person's back.
- [ ] **Transfers between own accounts** are left out of income and expense totals everywhere, with a visible note of how much was left out.
- [ ] **The espai colour** drives interaction and identity only (primary button, active nav item, selection, focus, links, suggestions, the espai dot). Money, data and state use fixed tokens.
- [ ] **Width.** Content max-width about 1,200 px; inputs sized to what they hold; wide screens get a detail panel instead of whitespace.
- [ ] **Money** goes through one component: `−13,72 €` in ink, `+2.150,00 €` in green, `0,00 €` muted, true minus sign, tabular figures, `≈` for estimates.
- [ ] **Dates.** Lists "10 des.", chart ticks "des.", headings "Dijous, 10 de desembre", alerts "fa 2 dies". No ISO dates anywhere a person reads.
- [ ] **Answers before tables.** Each screen opens with the sentence it exists to say ("Arribes a la nòmina del 10 de gener amb uns 2.390 € de marge", "7 moviments de 6 comerços esperen categoria"), then the detail.
- [ ] **One-line subtitles.** Longer explanations live in empty states and help, not at the top of every page.
- [ ] **One filled button per view.** Everything else is outlined or ghost.
- [ ] **Catalan accents** everywhere (Configuració, Previsió, Nòmina, Accés…); phase 6 adds a test.

**Dark, everywhere:** no hard-coded colours (charts paint with `style="fill: var(--…)"`); colour dots show their `--dot-ring`; nothing uses pure black or white.

---

## 0. Shell and sidebar

`reference/shared/Sidebar.dc.html` · every route

**Was.** The sidebar changed shape on Connexions bancàries, Tasques and Usuaris: the main navigation disappeared and only Administració was left, yet the espai selector stayed. Admin pages turned teal while the selector still said Personal. Espais looked alike: the selector was a plain select with no colour or balance.

**Now.**
- Espai mode: the mark and "Comptabilitat"; the espai switcher (colour dot, name, account and balance); "Cerca ⌘K"; Inici, Moviments (pending count), Previsió, Informes, Avisos (alert count); an "Espai" group with Xat (⌘J) and Configuració; Administració for admins; the person at the foot (name, role).
- Admin mode: "Torna a {espai}" at the top, "Administració · Afecta tota la instal·lació, no un espai.", then Accés, Bancs, Tasques. Neutral ink accent, no espai switcher.
- Old URLs redirect (301) to the routes in `HANDOFF.md`.

**Done when**
- [x] The sidebar is identical on every espai page and switches to admin mode on every admin page; the espai switcher never shows in admin mode.
- [x] The switcher shows each espai's dot, name and balance.
- [ ] Moviments carries the pending count; Avisos the alert count in `warn`.
- [x] Administració appears only for admins and uses the ink accent, never the espai colour.
- [x] Every old URL lands on its new home.
- [x] The search palette isn't designed yet: the "Cerca ⌘K" entry can open the existing search until it is.

**Dark**
- [x] The mark inverts: light tile, dark lines (`background: var(--ink)`, `stroke: var(--surface)`).
- [x] The active item sits on `--surface-raised` with its icon in `--primary-mark`.
- [x] The alert count is dark text on light gold (`--on-warn`).

## 1. Per revisar

`/e/:espai/moviments?vista=revisar` · `reference/desktop/Revisio.dc.html` · phone: section 11

**Was.** Every select started at "— tria una categoria —", hiding the model's proposal. Confirming applied to the whole merchant, but the queue listed transactions, so Condis 581 appeared twice. 183 px per decision: seven items took two screens. Raw bank strings were the titles, shown twice. "Confirma" in the espai colour repeated seven times down the page.

**Now.**
- A view of Moviments (tab "Per revisar" with its count), not a page of its own.
- The answer first: "7 moviments de 6 comerços esperen categoria", plus one line: the local model proposes, you decide, and what you confirm applies to the whole merchant within this espai.
- One row per merchant (about 64 px): initial, clean name, count and date range ("2 moviments · 16–28 nov."), raw bank text as secondary metadata, the proposal pre-selected, two alternatives (1, 2), "Una altra…" (opens the category menu), the total, "Accepta".
- Only the focused row's "Accepta ↵" is filled.
- A merchant with no proposal says "Sense proposta: tria'n una" and offers "Tria…".
- "Accepta les 5 propostes" and progress ("0 de 6 comerços") above the list.
- A side panel, "Si acceptes", says what the decision will do before it's made: "Condis 581 → Alimentació › Supermercat · S'aplica als 2 moviments pendents i a tots els que arribin d'aquest comerç a Pardals." The merchant's display name can be edited there ("Es mostrarà així a tot arreu"). "Aplica-ho també a Personal i Calella" is an unticked checkbox.
- Shortcuts, listed in the panel: J/K next and previous, ↵ accept, 1–2 alternative, E another category, S skip.

**Done when**
- [ ] No merchant appears twice in the queue.
- [ ] Every row with a proposal shows it pre-selected; ↵ accepts the focused row.
- [ ] J, K, ↵, 1, 2, E and S work, and focus is always visible.
- [ ] Accepting saves one merchant → category rule for this espai and categorises its pending moviments. It never rewrites moviments that already had a category.
- [ ] The "Si acceptes" text matches what actually happens (count and espai).
- [ ] The rule reaches other espais only when "Aplica-ho també…" is ticked.
- [ ] Renaming the merchant changes its name everywhere it's shown.
- [ ] "Accepta les N propostes" accepts only rows that have a proposal, then shows a toast with "Desfés" for about six seconds.
- [ ] An empty queue shows an empty state, not an empty table.

**Dark**
- [ ] The focused row's bar is `--primary-mark`.
- [ ] Suggested chips stay readable; the ↵ key cap inside the filled button is visible.
- [ ] The toast is the inverse of the page (near-white), its check in `--pos-on-ink`.

## 2. Moviments

`/e/:espai/moviments` · `reference/desktop/Moviments.dc.html` · phone: section 11

**Was.** Concepte and Comerç repeated the same text in almost every row. A "+" tag box and a pencil on every row: two hooks per line, all the time. No filters; "Cerca" sat 2,000 px from the table and CSV export was the most prominent control. The date repeated on every row. "recurrent" (a system flag) and "transferència" (a type) looked like the person's own tags.

**Now.**
- Tabs: Tots (count), Per revisar (count), Transferències (count). The Transferències view isn't designed yet.
- Filter bar: period ("Desembre 2026"), Categoria, Comerç, Compte, Etiqueta, Import. "Exporta" is a secondary button in the header.
- A summary line: "13 moviments · −719,74 €".
- Grouped by day, with the day's total in the group heading.
- One column per moviment: initial, clean merchant name, account (or card ·1234), system flags as badges (Recurrent, Transferència), the category chip, the amount. The category chip is the edit target; tags and notes appear on hover.
- "Mostra novembre" loads the previous month.
- Wide screens: a detail panel (`hx-get`), with merchant, date, account and amount; Categoria, Etiquetes ("Afegeix"), Nota; the rule in words ("Tots els moviments d'Amazon EU SARL van a Electrònica, en aquest espai." · "Canvia la regla"); the bank's own data (Concepte, masked IBAN); and three actions: "Divideix en parts", "És una transferència entre comptes", "Deixa'l fora dels informes".
- Multi-select uses `BulkBar` from the design system ("3 seleccionats", total, Categoria). It isn't drawn on this board.

**Done when**
- [ ] The raw bank text shows only when it differs from the clean name, and never as the title.
- [ ] Every filter narrows the list and the summary line together; the filters survive paging to the previous month.
- [ ] Day groups show correct day totals; the summary line matches the sum of the rows.
- [ ] Recurrent and Transferència are badges, visually distinct from tags.
- [ ] Clicking a category chip opens the category menu with "Recorda-ho" unticked (section 9).
- [ ] The detail panel loads without a full page reload, and its rule sentence matches the stored rule.
- [ ] Export is available but never the most prominent control.
- [ ] "Divideix en parts" stays out until the split dialog is designed.

**Dark**
- [ ] A selected row is `--primary-soft` with a 3 px `--primary-mark` bar.
- [ ] The picked category chip is the inverse of the page (`--ink` / `--on-ink`); income is `--pos`.
- [ ] The detail panel reads as a card on the page (`--surface`, `--line` border); the bulk bar floats on `--surface-overlay`.

## 3. Previsió and Recurrents

`/e/:espai/previsio`, `/e/:espai/previsio/recurrents` · `reference/desktop/Previsio.dc.html`, `Recurrents.dc.html` · phone: section 11

**Was.** "Esperat" ran flat between bills, ignoring day-to-day spending (about 450 € a month of variables), so the forecast was optimistic. The legend listed Optimista and Pessimista, but neither line was drawn. "Llindar de descobert 0,00 €" was a headline figure, though it's a setting. No "today" marker; the threshold was labelled only "L"; ISO dates on the axis. The real line started around −600 € on 11 September.

**Now: Saldo previst.**
- Horizon 30 / 90 / 180 dies; tabs Saldo previst and Recurrents (count).
- The answer first: "Arribes a la nòmina del 10 de gener amb uns 2.390 € de marge.", then how: confirmed recurrents plus habitual spending, "uns 15 € al dia".
- Four figures: Saldo d'avui (with the account), Punt més baix ("9 gen., el dia abans de cobrar"), Propera nòmina ("d'aquí a 31 dies"), D'aquí a 90 dies (≈ figure and its range).
- The chart: real line, forecast dashed, a band from "només rebuts" to "despesa alta", bill markers, the threshold labelled "Llindar", an "Avui" line, month ticks.
- "Propers rebuts" by month, with the forecast balance after each one, and "Gestiona els recurrents".
- "Com es calcula": today's balance + confirmed bills − habitual spending = the 90-day figure. Habitual spending is the daily average of non-recurring moviments over the last 12 months; the range runs from no variable spending to 25 € a day.
- The threshold as a setting line: "Llindar de descobert: 0 € · T'avisem si la previsió hi baixa · Canvia".

**Now: Recurrents.**
- A summary sentence: "Cada mes entren +2.150,00 € i en surten −447,38 € que ja saps que vindran."
- "Sembla recurrent": candidates found by the nightly analysis ("3 mesos seguits, cap al dia 5"), each with "És recurrent" / "No ho és".
- "Confirmats": Moviment, Cada, Import, Proper, Últims 6, and a "Previsió" switch per row ("Inclou … a la previsió"); "Net cada mes" at the foot; "Afegeix-ne un".
- Discarded ones collapsed: "2 descartats: no entren a la previsió ni generen avisos. Mostra'ls".
- A detail panel per recurrent: frequency, day with a margin ("cap al 12, amb marge de 3 dies"), expected amount (Fix · Mitjana · L'últim), "Avisa'm" (if it hasn't arrived 3 days later; if the amount changes by more than 20 %), the last charges with lateness, "Pausa-ho", "Ja no és recurrent".

**Done when**
- [ ] The forecast includes average variable spending; the band is drawn, and the legend lists only what's drawn.
- [ ] The answer sentence, the low point and the next payday agree with the chart.
- [ ] "Com es calcula" adds up exactly to the 90-day figure.
- [ ] History starts at the true opening balance, not at an arbitrary negative.
- [ ] Turning a recurrent's "Previsió" switch off removes it from the forecast at once.
- [ ] Discarded recurrents are out of the forecast and raise no alerts.
- [ ] A candidate accepted with "És recurrent" moves to Confirmats and enters the forecast on its own date.

**Dark**
- [ ] Real line `--ink`, forecast `--chart-forecast` with its band, threshold dashed `--neg`, "Avui" line `--ink-4`, axis labels `--ink-3`.
- [ ] The selected horizon segment sits on `--surface-raised`.
- [ ] Recurrent switches: on and off tracks both visible, white knob.

## 4. Inici

`/e/:espai` · `reference/desktop/Inici.dc.html` · phone: section 11

**Was.** Panell wasn't in the screenshots. The audit's finding that applies here: nothing compared espais side by side.

**Now.**
- Date, greeting and sync time ("Sincronitzat avui a les 06:30").
- One card per espai the person can see: balance and status ("Tot revisat", "7 per revisar", "Risc 22 des."); the current one marked "Ara mateix".
- Saldo previst: 30 / 90 dies, "Obre", the answer sentence, the chart, today's balance, low point, next payday and the 90-day figure.
- "Desembre, fins avui": spent so far against the monthly average, fixed and variable, the top categories and "3 més".
- "Últims moviments" (three) and "Tots".
- "Pendent a tots els espais": each item names its espai and has one action ("Revisa", "Mira").
- "Propers rebuts".
- A Xat prompt, "Pregunta sobre {espai} ⌘J", with two suggested questions.

**Done when**
- [ ] The espai cards show only espais the person can access, with correct balances and statuses.
- [ ] Pending items from other espais link into that espai.
- [ ] The forecast figures match Previsió exactly.
- [ ] The month's spending excludes transfers and matches Informes for the same period.

**Dark**
- [ ] Same chart checks as Previsió.
- [ ] The Xat prompt's icon is `--primary-mark`; espai dots show their ring.

## 5. Informes and Etiquetes

`/e/:espai/informes` (`?tab=etiquetes`) · `reference/desktop/Informes.dc.html`, `InformesEtiquetes.dc.html`

**Was.** Transfers between own accounts counted as spending ("Traspas Entre Comptes" was the eighth biggest item). "Mesos: 12" drew 13 bars and conflicted with Des de / Fins a. December was plotted like a full month, so the Resultat line dived below zero. Two breakdowns (by merchant and by category) sat far apart. In Etiquetes, Ingressos was 0,00 € in every row and Net was just −Despeses; tags used as projects were shown as a ledger; a "spotify" tag duplicated a merchant.

**Now: Resum.**
- Presets 3 mesos / 12 mesos / Aquest any / Tria; "Exporta".
- Tabs Resum, Categories (not designed yet), Etiquetes.
- The period in words: "Des. 2025 – nov. 2026 · 12 mesos complets. Desembre, en curs, no entra als totals."
- The transfers note: "400,00 € de traspassos entre els teus comptes, fora dels totals. Mostra'ls".
- Four figures: Ingressos, Despeses (fixed and variable), Estalvi (monthly average), Taxa d'estalvi.
- "Mes a mes": income, fixed and variable spending, savings.
- "On va la despesa", one module with a Categoria / Comerç toggle: Categoria, Part, Import, %, Moviments, and a total row.

**Now: Etiquetes.**
- "4 etiquetes sumen 26.393,81 € de despesa"; one line on what a tag is; "Gestiona les etiquetes" goes to Configuració.
- One card per tag: name, moviment count and period, total, monthly bars, the top two categories plus Altres, "Veure els N moviments".
- A tag whose moviments all come from one merchant gets a suggestion: "Per seguir un comerç no cal una etiqueta: el filtre Comerç ho fa sol." · "Filtra per …" · "Treu l'etiqueta" · "Mantén-la".

**Done when**
- [ ] "12 mesos" shows exactly 12 complete months; a custom range replaces the preset.
- [ ] The current month is marked "en curs" and left out of every total.
- [ ] Matched transfers are out of the totals, and "Mostra'ls" lists exactly the amount the note states.
- [ ] Category and merchant breakdowns sum to Despeses.
- [ ] A tag's total counts moviments from any category.
- [ ] "Veure els N moviments" opens Moviments filtered by that tag; "Filtra per …" filters by merchant.

**Dark**
- [ ] Income bars `--chart-income`; fixed and variable stacked with a 2 px `--surface` gap; categories in their dark values.
- [ ] Tag bars `--chart-tag`; tag chips `--tag-soft` / `--tag-ink`.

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

**Done when**
- [ ] One alert per condition: a changed forecast updates the existing alert and its history line instead of creating a new one.
- [ ] Missing bills group into one alert per espai.
- [ ] Each alert has one contextual action plus dismiss.
- [ ] "És el nou import" updates the recurrent and the forecast.
- [ ] Severity is never shown by colour alone.
- [ ] How and when alerts are sent is unchanged by the redesign.

**Dark**
- [ ] Warn, neg and info pills readable on their soft fills.
- [ ] The sidebar count uses `--on-warn`.

## 7. Configuració

`/e/:espai/configuracio` · `reference/desktop/Configuracio.dc.html`

**Was.** Espai: inputs 2,200 px wide; alert recipients as comma-separated free text; the espai's own accounts not listed. Categories: about 80 buttons ("Reanomena" and "Esborra" on every row); "sistema" on every row; empty subcategories dominated, and a parent with one child repeated its totals; the add form was always on top. Etiquetes: shown as a ledger.

**Now.**
- One page: "Configuració de {espai} · Tot el que hi ha aquí només afecta aquest espai." Sections General, Avisos, Comptes, Membres, Categories, Etiquetes. "Els canvis es desen sols."
- General: Nom; Color (swatches and "Personalitzat", with a live preview of a button, a chip and a nav item, and the note that a colour too light for white text gets a darker version on buttons); Descripció.
- Avisos: Llindar de descobert (a small € field; for a credit line, the limit as a negative number) and Qui els rep (e-mail chips; with nobody, alerts go to the installation's general recipients).
- Comptes: read-only (bank, masked IBAN, balance), "Gestiona a Administració".
- Membres: people and their role, "Gestiona l'accés".
- Categories: Despeses / Ingressos; "Mostra les buides (14)"; "Nova categoria"; Categoria, Moviments, Total; parents aggregate their children; empties collapsed into one line; "Pròpia" marks only categories the person created; click a name to rename; deleting a category with moviments asks where to move them. Creating also happens inline in the category menu (section 9).
- Etiquetes: an empty state that explains tags and links to Moviments.

**Done when**
- [ ] Every change saves on its own and confirms it; no Desa button on this page.
- [ ] No input is wider than its content needs.
- [ ] Recipients are e-mail chips, validated.
- [ ] The colour preview updates live, uses the guarded colour, and shows light and dark.
- [ ] The picker warns when a colour is close to red, green or amber (an audit proposal; not drawn on the board).
- [ ] Categories show no "sistema" label, hide empties until asked, and use a row menu instead of buttons on every row.
- [ ] Deleting a category with moviments never deletes moviments.

**Dark**
- [ ] The colour preview shows the button in both themes; swatches keep their literal colours.
- [ ] Avatars use `--on-ink`.

## 8. Administració

`/admin`, `/admin/bancs`, `/admin/tasques` · `reference/desktop/Administracio.dc.html`

**Was.** Entering admin pages changed the sidebar. Usuaris: every user was a fully expanded form; two users filled two screens, with the same sentence repeated for each. Connexions bancàries: "Espai del compte Compte Calella" (a doubled word) above full-width selects; consent expiry as plain text. Tasques: three overlapping lists and an empty "Engegar" heading; every task read "Mai" even after an import; developer copy ("bun run jobs") in the subtitle.

**Now.**
- Its own mode (section 0), ink accent. Subtitle: "Afecta tota la instal·lació. Ser administrador no dona accés a cap espai: l'accés es concedeix espai per espai."
- Accés als espais: a matrix of people × espais (Sense accés · Pot veure · Pot configurar) plus "Administra", with a one-line legend; "Convida algú"; password and deactivation in each person's menu.
- Connexions bancàries: one card per bank with status, last import and the consent countdown ("fins al 28 feb. · 80 dies"); "Sincronitza", "Renova el consentiment"; a compact accounts table (Compte, IBAN, Saldo, Espai); "Connecta un banc".
- Tasques programades: one table (Tasca, Horari, Darrera execució, Estat, Executa); manual runs recorded in the same history; "Cap error en 24 h"; the command moves to a details line.

**Done when**
- [ ] Changing access in the matrix takes effect at once and never grants admin by accident.
- [ ] Being an admin grants no espai access by itself.
- [ ] The consent countdown turns to a warning from 15 days and raises an alert.
- [ ] A manual sync appears in the task history.
- [ ] No developer commands in visible copy.

**Dark**
- [ ] The accent inverts: a light fill (`#E4E7EC`) with dark text on the primary button and the active nav item.

## 9. Category menu

`reference/shared/CategoryMenu.dc.html` · phone: `reference/mobile/MCategoria.dc.html` · rules in `HANDOFF.md`

**Done when**
- [ ] One component opens from every category chip and from "Una altra…"; on the phone it's a bottom sheet.
- [ ] Focus starts in search; ↑↓ move, ↵ applies the highlighted item (the proposal first), 1–3 pick a recent one, Esc closes.
- [ ] "Recorda-ho per a {comerç}" starts ticked in Per revisar and unticked from a single row in Moviments; its note states what it reaches.
- [ ] Unticked changes only this moviment; a rule never rewrites moviments that already had a category.
- [ ] With no match, "Crea-la" creates the category inside a parent, inheriting its colour and type; "Crea i aplica" does both in one step.

**Dark**
- [ ] The menu floats on `--surface-overlay`; the phone sheet has `--scrim` behind it and `--shadow-3`.

## 10. Xat panel

Any screen, ⌘J · `reference/desktop/XatPanel.dc.html` · rules in `HANDOFF.md`

**Done when**
- [ ] It opens beside the current screen, not on its own page, and its header says what it sees ("Veu el mateix que tu: Moviments de Personal").
- [ ] It runs on the local model only and says so in its footer ("Model local: les dades no surten de casa.").
- [ ] Its queries go through the same espai permission checks as the page.
- [ ] When it acts on the screen (filtering the list), it says so and offers "Desfés"; "Obre-ho a Previsió" hands the question to that screen.
- [ ] Setting up an alert from the chat ("Avisa'm si passo de 150 € al mes") is shown only as a suggestion: the confirmation step isn't designed, so ask before building it.

**Dark**
- [ ] The panel and its bubbles stay readable; its icon is `--primary-mark`.

## 11. Phone

`reference/mobile/` · `reference/shared/MTabBar.dc.html`

**Was.** Not covered by the screenshots. The Architecture board's decision: four jobs get a tab, the rest lives under Més.

**Now.**
- Tab bar: Inici, Moviments, Revisa (count), Previsió, Més.
- Inici: the espai's balance, the answer sentence, a small forecast chart and "Veure la previsió", what's pending across espais, the month's spending.
- Moviments: horizontally scrolling filter chips (period, Categoria, Compte, Etiqueta); day groups headed "Avui", "Ahir", then dates.
- Revisa: one merchant at a time ("Pardals · comerç 1 de 6", "Salta"), its moviments, the proposal as the main button, two alternatives, "Una altra categoria", and the note of what it reaches.
- Previsió: 30 d / 90 d / 180 d, the answer, the chart, four figures, upcoming bills with the balance after each.
- Més: espais with balance and pending count, then Informes, Avisos, Xat, "Configuració de {espai}", Administració (admins), the person, "Surt". After phase 5b, Aparença lives here too.

**Done when**
- [ ] Every screen works at 390 px with no horizontal scroll except the filter chips.
- [ ] Touch targets are at least 44 px.
- [ ] Revisa applies the same rule logic as Per revisar.
- [ ] Desktop and phone render the same server components; only layout differs.

**Dark**
- [ ] The tab bar follows `--surface`; the active tab is `--primary-mark`.
- [ ] Same chart checks on Inici and Previsió.
