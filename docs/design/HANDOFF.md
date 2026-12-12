# Comptabilitat redesign: handoff

Everything the codebase needs from the redesign, so the work doesn't depend on the design canvas. Put this folder in the repo at `docs/design/` and treat it as reference: the code becomes the source of truth from the first PR.

## Status

This file is the spec for tokens, copy and the behaviour boards below. It is not a queue. A session asked to "do the handoff" or "finish the screens" has no task: it opens [`tasks/README.md`](tasks/README.md) and takes the next eligible task, and only that one.

Shipped: foundations (tokens, self-hosted fonts, `colorUi`, `src/lib/format.ts`), the shell and the Catalan routes, and dark mode (the `theme` column, the cookie and the switch). Components are `hono/html` in `src/components/`, and the layout already links `tokens.css` and `components.css`. The xat panel was removed; do not build it.

Still open: the tasks in [`tasks/README.md`](tasks/README.md). The story of each screen is in [`SCREENS.md`](SCREENS.md). Not designed yet, and blocked in the queue: Informes › Categories (task 40), Moviments › Transferències (task 41), the split dialog (task 42), the search palette (task 43), the login page (task 44). The user menu that shipped with dark mode (name, Aparença, Tanca la sessió) stays as it is; there is no task to extend it.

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

**Rollout.** Dark mode is on (phase 5b). Pages that still use the old classes keep `legacy`, which forces light, so a dark choice does not restyle them. A screen leaves `legacy` when it is drawn with the tokens.

## Screens and routes

| Screen | Route | Replaces |
| --- | --- | --- |
| Inici | `/e/:espai` | Panell |
| Moviments | `/e/:espai/moviments` (`?vista=revisar`, `?vista=transferencies`) | Moviments, Per revisar |
| Previsió | `/e/:espai/previsio`, `/e/:espai/previsio/recurrents` | Previsio, Recurrents |
| Informes | `/e/:espai/informes` (`?tab=categories`, `?tab=etiquetes`) | Informes, Etiquetes (report) |
| Avisos | `/e/:espai/avisos` | Avisos (moves out of Configuració) |
| Configuració | `/e/:espai/configuracio` (sections: general, avisos, comptes, membres, categories, etiquetes) | Espai, Categories, Etiquetes (manage) |
| Administració | `/administracio`, `/administracio/bancs`, `/administracio/tasques` | Usuaris, Connexions bancàries, Tasques |

Old URLs redirect (301) to their new homes. The xat panel was removed; do not build it.

## Phases

1. **Logic fixes.** Done: transfers, forecast, alert dedup, report periods.
2. **Foundations.** Done. `css/tokens.css`, `css/components.css` and the icons are served. Inter and Space Grotesk are self-hosted. `colorUi` is stored when a colour is saved. On-screen money and dates go through `src/lib/format.ts`.
3. **Components.** In the code, as `hono/html` in `src/components/`: `Button`, `Field`, `Amount`, `Icon`, `Sidebar` and the rest the shell uses. A page that still uses the old classes keeps `legacy`.
4. **Shell and navigation.** Done. The sidebar, Administració as its own mode, and the Catalan routes above. Old pages render inside the new shell until migrated.
5. **Screens.** Open. One task at a time, from [`tasks/README.md`](tasks/README.md). A screen is done when every task that names it is `done`.
5b. **Dark mode on.** Done. The `theme` column and cookie, `ThemeSwitch`, the `theme-color` metas. Pages with `legacy` stay light. A task that drops `legacy` includes that slice's dark checks.
6. **Copy pass.** Open. Task 36, and it runs last. One string catalogue; every Catalan accent restored; a test that fails on known accent-less words (Previsio, Configuracio, Analisi, Nomina, Acces, bancaries…).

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

**Xat panel.** Withdrawn. The panel, the page and the shortcut were removed. Do not build them. Classification and the written reports stay; they are not the chat. The board `reference/desktop/XatPanel.dc.html` is the old drawing.

## Not designed yet

Do not build these. They are tasks 40–44, `blocked`, until a person points the task at a design and sets it to `ready`.

Informes › Categories tab (40) · Moviments › Transferències view (41) · the split dialog, and delete confirmations that `SCREENS.md` does not already describe (42) · the search palette (43) · the login page (44). Deleting a category that has movements is task 24, which is specified. The user menu exists only as far as the dark-mode board shows it (name, Aparença, Tanca la sessió).
