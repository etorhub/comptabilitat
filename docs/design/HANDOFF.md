# Comptabilitat redesign: handoff

Everything the codebase needs from the redesign, so the work doesn't depend on the design canvas. Put this folder in the repo at `docs/design/` and treat it as reference: the code becomes the source of truth from the first PR.

## What's in here

| Path | What it is |
| --- | --- |
| `DESIGN-SYSTEM.md` | The rules: copy, the espai colour model, dark mode, money and dates, type, space, states, icons. Read first. |
| `tokens.json` | Every token with a usage note, in eight themes: the three example espais and Administració, each light and dark ("· fosc"). The source for `css/tokens.css`. |
| `css/tokens.css` | Tokens as CSS custom properties for light and dark (`data-theme` and `prefers-color-scheme`), plus the espai-theme rule (`color-mix`). |
| `css/components.css` | Every component class used in the mockups (`.btn`, `.cat`, `.amt`, `.tbl`, `.nav-item`, `.review-row`…). State lives in `.is-*` classes. |
| `icons/` | 43 stroke icons (24 px grid, 1.8 stroke). Used as CSS masks: `<span class="ic ic-home" aria-hidden="true"></span>`. `select-chev.svg` is the grey chevron inside native selects. |
| `logo/comptabilitat-mark.svg` | The mark (no real logo exists yet). |
| `src/espai-color.ts` | The contrast guard: turns the colour an espai picked into fill colours that keep white text at 4.6:1 or more, in light (`espaiUi`) and dark (`espaiUiDark`, which also lifts very dark picks). `espaiStyle()` builds the root's style attribute. |
| `src/format.ts` | Money, estimate and date formatting in Catalan. |
| `reference/desktop/*.dc.html` | The eight redesigned desktop screens, plus three added later: `Recurrents`, `InformesEtiquetes`, `XatPanel`. |
| `reference/mobile/*.dc.html` | The five phone screens, plus `MCategoria` (the category menu as a bottom sheet). |
| `reference/shared/` | The sidebar, the phone tab bar and `CategoryMenu` (the category picker used on every screen with a category chip). The sidebar and tab bar take a `theme` prop. |
| `reference/dark/DarkMode.dc.html` | The dark-mode spec: switching, neutrals and depth, the espai colour in dark, state, categories and charts, components, rules. The canvas also has every screen in dark (`Dark*.dc.html`): the same markup with `data-theme="dark"` on the root, so they aren't repeated here. |
| `SCREENS.md` | Per screen: what was wrong, what the redesign does instead, a Done-when checklist and the dark-mode checks. A status table to tick as screens pass. |

The `.dc.html` files are design-canvas artboards. Read the markup inside `<x-dc>…</x-dc>`: it uses the classes in `css/components.css` directly, so it is the best guide to the intended HTML. Ignore `<helmet>`, `<dc-import>` (it mounts `reference/shared/Sidebar.dc.html` or `MTabBar.dc.html`), `{{…}}` holes and the `<script type="text/x-dc">` block. Data in them is illustrative.

## The espai colour model

- Each espai has `color` (what the person picked) and, new, `colorUi` = `espaiUi(color)` from `src/espai-color.ts`, computed when the colour is saved. Back-fill existing espais once.
- The layout renders `<body class="app" style={espaiStyle(color, colorUi)}>`, which writes `--espai`, `--espai-ui` and `--espai-ui-dark`. The dark fill is computed at render time, so it needs no column. `css/tokens.css` derives `--primary`, `--primary-ink`, `--primary-soft`, `--primary-line`, `--primary-mark` and `--focus` from them, with different mixes in dark.
- The espai colour drives interaction and identity only: primary buttons, the active nav item, selection, focus, links, suggestions, the espai dot. Data and state colours are fixed tokens (`--pos`, `--warn`, `--neg`, `--info`, `--cat-*`, `--chart-*`).
- Administració isn't an espai: add `is-admin` to the root (`class="app is-admin"`) and it gets a neutral ink accent (inverted in dark).
- The colour picker shows its preview in light and dark, so a pick that needs lifting in dark is visible before saving.

## Dark mode

Designed: the tokens, the components and every screen exist in dark. In code it is mostly free once screens use the tokens, with four pieces of work:

1. **The preference.** A `theme` on the user: `system` (default), `light` or `dark`. It belongs to the person, not the espai. Mirror it in a `theme` cookie so the first paint is right, including on the login page. This is one new column with a default, so it's additive, but it is still a schema migration: ask before running it.
2. **The layout.** Render `<html data-theme="light">` or `"dark"` when the person chose one, and no attribute for Sistema; `css/tokens.css` handles Sistema with `prefers-color-scheme`, so there's no script and no flash. Add `<meta name="color-scheme" content="light dark">` and two `theme-color` metas (`#F4F5F7` light, `#0E1014` dark, each with its `media` query) for the phone's browser bar.
3. **The switch.** `ThemeSwitch` (Sistema · Clar · Fosc) in the avatar menu at the foot of the sidebar, and under Més on a phone. It posts the choice and applies at once: `HX-Refresh: true` is enough for something people change rarely.
4. **No hard-coded colours.** Every colour comes from a token. SVG charts paint with `style="fill: var(--chart-forecast)"`, never `fill="#2B4FD8"` (presentation attributes don't follow the theme); the 2 px gaps between stacked bars are `stroke: var(--surface)`. A test that fails on a hex colour in a template, outside the colour picker's swatches, keeps it that way.

Exports (CSV, PDF, emails) stay light.

**Rollout.** Don't let dark mode reach anyone while some pages still have their old, hard-coded colours: a person whose device is dark would get half-dark pages. Until the last screen is migrated (end of phase 5), render `<html data-theme="light">` on every page and hide the switch. Turning dark mode on is then a separate, small step (phase 5b below).

## Screens and routes (proposal; keep the existing `/e/:espai/…` pattern)

| Screen | Route | Replaces |
| --- | --- | --- |
| Inici | `/e/:espai` | Panell |
| Moviments | `/e/:espai/moviments` (`?vista=revisar`, `?vista=transferencies`) | Moviments, Per revisar |
| Previsió | `/e/:espai/previsio`, `/e/:espai/previsio/recurrents` | Previsio, Recurrents |
| Informes | `/e/:espai/informes` (`?tab=categories`, `?tab=etiquetes`) | Informes, Etiquetes (report) |
| Avisos | `/e/:espai/avisos` | Avisos (moves out of Configuració) |
| Configuració | `/e/:espai/configuracio` (sections: general, avisos, comptes, membres, categories, etiquetes) | Espai, Categories, Etiquetes (manage) |
| Administració | `/admin`, `/admin/bancs`, `/admin/tasques` | Usuaris, Connexions bancàries, Tasques |

Old URLs redirect (301) to their new homes. Xat becomes a side panel available from any screen (⌘J, see `XatPanel`); keep its current page until the panel exists.

## Phases

1. **Logic fixes.** Done: transfers, forecast, alert dedup, report periods.
2. **Foundations.** Add `css/tokens.css`, `css/components.css` and the icons to the static assets (dark values included, but every page renders `data-theme="light"` for now). Self-host Inter and Space Grotesk as woff2 (no Google Fonts requests). Add the `colorUi` column and the guard. Add `src/format.ts` and replace every ad-hoc money and date formatting with it. Nothing should look redesigned yet; old pages keep working.
3. **Components.** Server-rendered (hono/jsx) components with the design system's names: `Button`, `Field`, `Tabs`, `Segmented`, `CategoryChip`, `Badge`, `StatusPill`, `Filter`, `Amount`, `TransactionRow`, `ReviewRow`, `Kpi`, `Alert`, `Notice`, `Toast`, `BulkBar`, `EmptyState`, `Icon`, `Sidebar`, `TabBar`. Full pages and HTMX fragments render the same components.
4. **Shell and navigation.** New sidebar, Administració as its own mode, routes and redirects as above. Old pages render inside the new shell until migrated.
5. **Screens**, in this order: Per revisar, Moviments (detail side panel via `hx-get`), Previsió, Inici, Informes, Avisos, Configuració, Administració; phone layouts last.
5b. **Dark mode on.** The `theme` column and cookie, `ThemeSwitch`, the `theme-color` metas; stop forcing `data-theme="light"`. Check each screen in both themes, charts first.
6. **Copy pass.** One string catalogue; every Catalan accent restored; a test that fails on known accent-less words (Previsio, Configuracio, Analisi, Nomina, Acces, bancaries…).

## Behaviour decided in the later boards

These boards settle behaviour as well as layout, so treat the rules below as part of the spec.

**Category menu** (`reference/shared/CategoryMenu.dc.html`, phone: `reference/mobile/MCategoria.dc.html`)
- Opens from any category chip and from "Una altra…" in Per revisar. One component everywhere; on the phone it is a bottom sheet.
- Focus starts in the search field. ↑↓ move, ↵ applies the highlighted item (the proposal is highlighted first), 1–3 pick a recent category, Esc closes.
- **"Recorda-ho per a {comerç}"** saves a merchant → category rule:
  - In Per revisar it starts **checked**: there the decision is per merchant. The note under it says what it reaches ("S'aplica als 2 pendents i als que arribin a Pardals").
  - From a single row in Moviments it starts **unchecked**: one correction shouldn't quietly change every future payment. Unchecked means only this moviment changes.
  - A rule applies to pending moviments and to new ones in that espai. It never rewrites moviments that already have a category. Retroactive application would be a separate, explicit action with a count and a confirmation.
- When the search has no match, "Crea-la" creates the category inline: name, parent ("Dins de"), and it inherits the parent's colour and type (despesa/ingrés). "Crea i aplica" creates it and applies it in one step. This replaces the create form at the top of Configuració › Categories.

**Recurrents** (`reference/desktop/Recurrents.dc.html`, tab inside Previsió)
- Confirmed recurrents enter the forecast on their own dates; the rest of spending enters as a daily average.
- Discarded ones stay listed (collapsed) and are out of the forecast and of alerts.

**Informes › Etiquetes** (`reference/desktop/InformesEtiquetes.dc.html`)
- A tag is a project: it counts moviments from any category. Tags are added from Moviments, not here.
- Following a single merchant doesn't need a tag: the Comerç filter does it.

**Xat panel** (`reference/desktop/XatPanel.dc.html`)
- A side panel from any screen (⌘J). It sees what the person sees: the current espai and screen, shown at the top ("Veu el mateix que tu: Moviments de Personal").
- It runs on the local model only, and says so in its footer. Enforce the scope on the server (the panel's queries go through the same espai permission checks as the page) rather than trusting the prompt.

## Not designed yet (build from the system, then review)

Informes › Categories tab · Moviments › Transferències view · split dialog and delete confirmations · the login page. The user menu exists only as far as the dark-mode board shows it (name, Aparença, Tanca la sessió).
