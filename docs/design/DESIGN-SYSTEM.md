Comptabilitat is a family accounting app: espais (Personal, Pardals, Calella…) hold bank accounts, moviments, categories and a cash forecast. This system is a quiet ledger. Cool neutrals carry almost everything, each espai's own colour carries the actions, and a small set of fixed colours carries meaning: money direction, state and category. Every screen leads with the answer it exists to give, then shows the table.

## Content

- Write the interface in Catalan, addressing the reader as "tu". Use sentence case everywhere, buttons and headings included.
- Write every accent: Previsió, Anàlisi, Sincronització, Classificació, Nòmina, Accés, bancàries, només, aquí, caràcters. A label without its accent is a bug.
- Put a verb on every button: "Accepta", "Desa", "Renova el consentiment", "Connecta un banc". Never "OK". Never use "Confirma" for everything.
- Lead with the answer, as a sentence: "Arribes a la nòmina del 10 de gener amb uns 2.390 € de marge." / "7 moviments de 6 comerços esperen categoria." Not "Llindar de descobert 0,00 €".
- Keep help to one line under the title. Longer explanations belong in empty states ("Encara no hi ha etiquetes…").
- Show a cleaned merchant name ("Condis 581") as the title and the bank's raw text ("Transaccion Contactless en Condis 581 Barc") as `caption` metadata, never twice.
- Group repeats instead of listing them: "5 moviments previstos no han arribat", "Bar el Racó · 2 moviments".
- No emoji, no exclamation marks.

| Write | Instead of |
| --- | --- |
| Accepta · Desa · Renova | OK · Confirma |
| Arribes a la nòmina amb 2.390 € | Llindar de descobert 0,00 € |
| Sense categoria | — tria una categoria — |
| 3 rebuts no han arribat | three separate alerts |

## Colour

### The espai colour is the primary

Each espai picks a colour in its settings. That colour, and only it, marks action and identity: filled buttons (`Button` primary), the active nav item, selection, focus, links, suggestions and the espai dot.

- `espai` is the raw colour the person picked. Use it only for identity: the dot in the switcher, cross-espai cards, chips naming an espai.
- `espai-ui` is the contrast-safe version used for fills. When white text on the raw colour is under 4.5:1, the server stores a darker colour of the same hue here (Calella: raw `#0E9384` is 3.8:1, so `espai-ui` is `#0C7C70`, 5.1:1).
- `primary` follows `espai-ui`. `on-primary` is the text on it. `primary-ink` is for hover and link text, `primary-soft` for tinted fills, `primary-line` for tinted borders. `focus` is the ring.
- The themes here are example espais (Personal, Pardals, Calella) plus Administració, which is not an espai and uses ink as its accent. Switch theme to see the same components in each.
- In the app, derive the tints at runtime from the two values the server writes on the page root. One variable then re-themes a page, a panel or a live preview in the colour picker:

```css
/* <body class="app" style="--espai:#C2410C; --espai-ui:#C2410C"> */
.app {
  --primary: var(--espai-ui, var(--espai));
  --on-primary: var(--espai-on, #fff);
  --primary-ink: color-mix(in oklab, var(--primary) 80%, #000);
  --primary-soft: color-mix(in oklab, var(--primary) 9%, #fff);
  --primary-line: color-mix(in oklab, var(--primary) 30%, #fff);
  --focus: 0 0 0 3px color-mix(in oklab, var(--primary) 30%, transparent);
}
```

- Use one filled `primary` button per view. Everything else is a secondary or ghost button.
- Never use the espai colour for data or state. Charts, money, alerts and status pills keep fixed colours, so a green espai can't look like income and a red one can't look like an error.
- In the colour picker, warn when a chosen colour sits close to `neg`, `pos` or `warn`.

### Neutrals

Set pages on `surface` and the app frame and sidebar on `bg`. Use `surface-2` for hover and day-group rows, `surface-3` for tracks and the segmented control. Draw dividers with `line`, control borders with `line-2`. Write text in `ink`, secondary text in `ink-2`, labels and metadata in `ink-3`. `ink-4` is decoration only, never text.

### State

`pos` (income, success), `warn` (attention), `neg` (risk, a projected balance under the threshold) and `info` are fixed in every espai. Each has a `-soft` fill and always comes with an icon or a sign, never colour alone. `warn` is gold-amber so it stays apart from warm espai colours like Pardals' rust.

### Category and chart colours

Parent categories take `cat-*` in this fixed order: habitatge, transport, salut, alimentacio, subscripcions, compres, oci, subministraments. Neighbours were checked for colour-blind separation. Subcategories inherit the parent's colour. A ninth parent folds into `cat-altres`. A category dot always sits next to its name.

Charts use `chart-*`: real balance in `ink`, the forecast in `chart-forecast` with a 10% band, income `chart-income`, fixed and variable spending `chart-fixed` and `chart-variable`, gridlines `chart-grid`. The threshold is a dashed `neg` line labelled "Llindar 0 €". Mark today with an "Avui" line.

## Money and dates

- Write money with a true minus sign (U+2212), Catalan separators and a non-breaking space before €: `−13,72 €`, `+2.150,00 €`.
- Sign is the first cue. Expenses stay in `ink`, income is `pos`, zero is `ink-3`. Use `neg` only for a projected balance under the threshold. Estimates carry ≈ and drop the cents: `≈ 2.390 €`.
- Use tabular figures (`num`) in every column of numbers, right-aligned.
- Dates: lists `10 des.`, day headers `Dijous, 10 de desembre`, chart ticks `des.`, alerts `avui · ahir · fa 3 dies`, other years `10 gen. 2027`. ISO dates stay in exports and URLs.

## Type

Inter (`font-ui`) carries the interface and every figure in a table. Space Grotesk (`font-display`) carries page titles, card titles and headline figures. Use the styles: `display` for covers and empty states, `h1` once per screen, `h2` for card titles, `kpi` and `kpi-sm` for headline figures, `h3` for row titles, `body` by default, `small` for chips and secondary text, `caption` for metadata and raw bank text, and `overline` (uppercase) for section labels only, never for buttons.

## Space, shape and layout

- Space in 4 px steps: `space-1` … `space-16`. Cards pad `space-5`. Sections sit `space-6` to `space-8` apart.
- Radius: `r-xs` badges, `r-md` controls, `r-lg` cards, `r-xl` sheets, `r-pill` chips and counts.
- Prefer borders (`line`) to shadows. `shadow-1` marks the active nav item and the selected segment. `shadow-2` is only for things that float: toasts, the bulk bar, menus.
- Desktop controls are `control` (36 px) or `control-sm` (30 px). On phones, every target is at least `control-lg` (44 px).
- Cap content at `content-max` (1,200 px). A wide screen gets a detail panel, never wider rows. The sidebar is 240 px and never changes shape. Administració is a separate mode with its own sidebar and a way back.

## States

Hover is `surface-2`. A selected row is `primary-soft` with a 3 px `primary` inset bar on its leading edge. Focus is `focus`, never the outline alone. A model suggestion is a `CategoryChip` in its suggested state with the bulb icon, and Enter accepts it.

## Iconography

The system's own 24 px stroke set (1.8 stroke, round caps), in `assets/Icons`. In the app, icons are CSS masks that take the text colour: `<span class="ic ic-home" aria-hidden="true"></span>`, sized `ic-xs` 14, `ic-sm` 16, default 18, `ic-lg` 20, `ic-xl` 24. Icon-only buttons need an `aria-label`. No emoji, no icon fonts.

## Logo

There is no logo yet. The mark in `assets/Logos` (three ledger lines on an ink tile) sits beside the word "Comptabilitat", set in `font-display` 600. Use the mark only at 28–32 px, in the sidebar and the cover.

## Building screens

- Load `components/bundle.css` after the tokens. Put `class="app"` on the page root and set `--espai` (and `--espai-ui` when the guard changed it) there.
- State lives in `.is-*` classes (`is-active`, `is-selected`, `is-suggested`, `is-set`), so a fragment swapped in by HTMX keeps its look.
- Group transactions by day with the day's total, as `TransactionRow` shows. Open details in a side panel, not a new page.
- Wrap wide tables in `tbl-wrap` so they scroll on a phone. Stack the sidebar above the content under 800 px. On a phone, use `TabBar` with Inici, Moviments, Revisa, Previsió and Més.
