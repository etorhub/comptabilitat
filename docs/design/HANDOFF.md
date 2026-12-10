# Comptabilitat redesign: handoff

Everything the codebase needs from the redesign, so the work doesn't depend on the design canvas. Put this folder in the repo at `docs/design/` and treat it as reference: the code becomes the source of truth from the first PR.

## What's in here

| Path | What it is |
| --- | --- |
| `DESIGN-SYSTEM.md` | The rules: copy, the espai colour model, money and dates, type, space, states, icons. Read first. |
| `tokens.json` | Every token with a usage note. The source for `css/tokens.css`. |
| `css/tokens.css` | Tokens as CSS custom properties, plus the espai-theme rule (`color-mix`). |
| `css/components.css` | Every component class used in the mockups (`.btn`, `.cat`, `.amt`, `.tbl`, `.nav-item`, `.review-row`…). State lives in `.is-*` classes. |
| `icons/` | 43 stroke icons (24 px grid, 1.8 stroke). Used as CSS masks: `<span class="ic ic-home" aria-hidden="true"></span>`. `select-chev.svg` is the grey chevron inside native selects. |
| `logo/comptabilitat-mark.svg` | The mark (no real logo exists yet). |
| `src/espai-color.ts` | The contrast guard: turns the colour an espai picked into a fill colour that keeps white text at 4.6:1 or more. |
| `src/format.ts` | Money, estimate and date formatting in Catalan. |
| `reference/desktop/*.dc.html` | The eight redesigned desktop screens. |
| `reference/mobile/*.dc.html` | The five phone screens. |
| `reference/shared/` | The sidebar and phone tab bar. |

The `.dc.html` files are design-canvas artboards. Read the markup inside `<x-dc>…</x-dc>`: it uses the classes in `css/components.css` directly, so it is the best guide to the intended HTML. Ignore `<helmet>`, `<dc-import>` (it mounts `reference/shared/Sidebar.dc.html` or `MTabBar.dc.html`), `{{…}}` holes and the `<script type="text/x-dc">` block. Data in them is illustrative.

## The espai colour model

- Each espai has `color` (what the person picked) and, new, `colorUi` = `espaiUi(color)` from `src/espai-color.ts`, computed when the colour is saved. Back-fill existing espais once.
- The layout renders `<body class="app" style="--espai:{color};--espai-ui:{colorUi}">`. `css/tokens.css` derives `--primary`, `--primary-ink`, `--primary-soft`, `--primary-line` and `--focus` from those two.
- The espai colour drives interaction and identity only: primary buttons, the active nav item, selection, focus, links, suggestions, the espai dot. Data and state colours are fixed tokens (`--pos`, `--warn`, `--neg`, `--info`, `--cat-*`, `--chart-*`).
- Administració isn't an espai: add `is-admin` to the root (`class="app is-admin"`) and it gets a neutral ink accent.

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

Old URLs redirect (301) to their new homes. Xat becomes a side panel available from any screen (⌘J); keep its current page until the panel exists.

## Phases

1. **Logic fixes.** Done: transfers, forecast, alert dedup, report periods.
2. **Foundations.** Add `css/tokens.css`, `css/components.css` and the icons to the static assets. Self-host Inter and Space Grotesk as woff2 (no Google Fonts requests). Add the `colorUi` column and the guard. Add `src/format.ts` and replace every ad-hoc money and date formatting with it. Nothing should look redesigned yet; old pages keep working.
3. **Components.** Server-rendered (hono/jsx) components with the design system's names: `Button`, `Field`, `Tabs`, `Segmented`, `CategoryChip`, `Badge`, `StatusPill`, `Filter`, `Amount`, `TransactionRow`, `ReviewRow`, `Kpi`, `Alert`, `Notice`, `Toast`, `BulkBar`, `EmptyState`, `Icon`, `Sidebar`, `TabBar`. Full pages and HTMX fragments render the same components.
4. **Shell and navigation.** New sidebar, Administració as its own mode, routes and redirects as above. Old pages render inside the new shell until migrated.
5. **Screens**, in this order: Per revisar, Moviments (detail side panel via `hx-get`), Previsió, Inici, Informes, Avisos, Configuració, Administració; phone layouts last.
6. **Copy pass.** One string catalogue; every Catalan accent restored; a test that fails on known accent-less words (Previsio, Configuracio, Analisi, Nomina, Acces, bancaries…).

## Not designed yet (build from the system, then review)

Recurrents tab · Informes › Categories and Etiquetes tabs · Moviments › Transferències view · Xat side panel · category menu, split dialog and delete confirmations · login and the user menu · dark mode.
