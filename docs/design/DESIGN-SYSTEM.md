Comptabilitat is a family accounting app: espais (Personal, Pardals, Calella…) hold bank accounts, moviments, categories and a cash forecast. This system is a quiet ledger. Cool neutrals carry almost everything, each espai's own colour carries the actions, and a small set of fixed colours carries meaning: money direction, state and category. Every screen leads with the answer it exists to give, then shows the table.

## Content

- Write the interface in Catalan, addressing the reader as "tu". Use sentence case everywhere, buttons and headings included.
- Write every accent: Previsió, Anàlisi, Sincronització, Classificació, Nòmina, Accés, bancàries, només, aquí, caràcters. A label without its accent is a bug.
- Put a verb on every button: "Accepta", "Desa", "Renova el consentiment", "Connecta un banc". Never "OK". Never use "Confirma" for everything.
- Lead with the answer, as a sentence: "Arribes a la nòmina del 10 de gener amb uns 2.390 € de marge." / "7 moviments de 6 comerços esperen categoria." Not "Llindar de descobert 0,00 €".
- Keep help to one line under the title. Longer explanations belong in empty states ("Encara no hi ha etiquetes…").
- Show a cleaned merchant name ("Condis 581") as the title and the bank's text without its operation words ("Condis 581 Barc", not "Transaccion Contactless en Condis 581 Barc") as `caption` metadata, never twice. A Bizum is "BIZUM - Sopar" and a transfer is the concept written in it. The raw text is only in the movement's panel, under "Del banc".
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
- `espai-ui-dark` is the fill for dark mode. The guard keeps white text on it at 4.6:1 or more and lifts a very dark pick until the fill reaches 3:1 against the dark `surface`, so a navy or black espai still has visible buttons (navy `#1E3A8A` becomes `#3F60B4`). For Personal, Pardals and Calella it equals `espai-ui`.
- `primary` follows `espai-ui` (`espai-ui-dark` in dark). `on-primary` is the text on it. `primary-ink` is for hover and link text, `primary-soft` for tinted fills, `primary-line` for tinted borders, `primary-mark` for thin marks (the active nav icon, the selection bar, a focused border). `focus` is the ring.
- The themes here are example espais (Personal, Pardals, Calella) plus Administració, which is not an espai and uses ink as its accent, each in light and in dark ("· fosc"). Switch theme to see the same components in each.
- In the app, derive the tints at runtime from the values the server writes on the page root. One variable then re-themes a page, a panel or a live preview in the colour picker:

```css
/* <body class="app" style="--espai:#C2410C; --espai-ui:#C2410C; --espai-ui-dark:#C2410C"> */
.app {
  --primary: var(--espai-ui, var(--espai));
  --on-primary: var(--espai-on, #fff);
  --primary-ink: color-mix(in oklab, var(--primary) 80%, #000);
  --primary-soft: color-mix(in oklab, var(--primary) 9%, var(--surface));
  --primary-line: color-mix(in oklab, var(--primary) 30%, var(--surface));
  --primary-mark: var(--primary);
  --focus: 0 0 0 3px color-mix(in oklab, var(--primary) 30%, transparent);
}
[data-theme="dark"] .app {
  --primary: var(--espai-ui-dark, var(--espai-ui, var(--espai)));
  --primary-ink: color-mix(in oklab, var(--primary) 55%, #fff);
  --primary-soft: color-mix(in oklab, var(--primary) 18%, var(--surface));
  --primary-line: color-mix(in oklab, var(--primary) 45%, var(--surface));
  --primary-mark: var(--primary-ink);
  --focus: 0 0 0 3px color-mix(in oklab, var(--primary) 55%, transparent);
}
```

- Use one filled `primary` button per view. Everything else is a secondary or ghost button.
- Never use the espai colour for data or state. Charts, money, alerts and status pills keep fixed colours, so a green espai can't look like income and a red one can't look like an error.
- In the colour picker, warn when a chosen colour sits close to `neg`, `pos` or `warn`.

### Neutrals

Set pages on `surface` and the app frame and sidebar on `bg`. Use `surface-2` for hover and day-group rows, `surface-3` for tracks and the segmented control, `surface-raised` for the selected segment and the active nav item, `surface-overlay` for menus, sheets and the bulk bar. Draw dividers with `line`, control borders with `line-2`. Write text in `ink`, secondary text in `ink-2`, labels and metadata in `ink-3`. `ink-4` is decoration only, never text. On an `ink` fill (the picked category chip, avatars, the toast) write in `on-ink`.

### State

`pos` (income, success), `warn` (attention), `neg` (risk, a projected balance under the threshold) and `info` are fixed in every espai. Each has a `-soft` fill and always comes with an icon or a sign, never colour alone. `warn` is gold-amber so it stays apart from warm espai colours like Pardals' rust.

### Category and chart colours

Parent categories take `cat-*` in this fixed order: habitatge, transport, salut, alimentacio, subscripcions, compres, oci, subministraments. Neighbours were checked for colour-blind separation. Subcategories inherit the parent's colour. A ninth parent folds into `cat-altres`. A category dot always sits next to its name.

Charts use `chart-*`: real balance in `ink`, the forecast in `chart-forecast` with a 10% band, income `chart-income`, fixed and variable spending `chart-fixed` and `chart-variable` (two steps of one orange, the darker one fixed), gridlines `chart-grid`, a tag's bars `chart-tag`, the same months a year before `chart-previous`. The threshold is a dashed `neg` line labelled "Llindar 0 €". Mark today with an "Avui" line. Paint SVG marks through the tokens (`style="fill: var(--chart-forecast)"`, `stroke: var(--surface)` for the 2 px gaps), never `fill="#2B4FD8"`, or the chart stays light in dark mode.

## Dark mode

Dark mode is the same app with a second set of values. Layout, type, spacing, copy and the meaning of every colour stay as they are.

**Designs are drawn in light only.** There are no dark boards to keep. A board paints with tokens and never with a colour of its own, and the dark version comes from the second set of values. A colour that needs a different treatment in dark, an opacity included, needs a token with both values.

- **Switching.** The person picks Sistema, Clar or Fosc in the user menu (`ThemeSwitch`); Sistema is the default and follows the device. The choice is theirs, not the espai's. The page carries `data-theme="light"` or `"dark"` on `<html>`, or nothing for Sistema, where a `prefers-color-scheme` block applies the dark values. No script, no flash.
- **Neutrals.** A cool near-black ladder: `bg` #0E1014 (frame and sidebar), `surface` #15181D (pages, cards), `surface-2`, `surface-3`, then `surface-overlay` and `surface-raised` above them. Text is near-white `ink` #ECEEF2, never pure white, with `ink-3` at 6.6:1 on `surface`.
- **Depth comes from lightness.** In light, floating things are white with a shadow. In dark a shadow hardly shows, so menus, sheets and the bulk bar step up to `surface-overlay`, and the selected segment and active nav item step up to `surface-raised`. Shadows get darker and gain a faint white hairline.
- **The espai colour.** Fills use `espai-ui-dark` (see above), still with white text. Links and tinted text use the lighter `primary-ink`; thin marks use `primary-mark`, which is `primary-ink` in dark, because a mid-tone fill is too dim as a 2 px line. Administració turns its ink accent into a light one with dark text.
- **Fixed colours keep their meaning, one step lighter.** `pos`, `warn`, `neg`, `info`, every `cat-*` and `chart-*` have dark values of the same hue, in the same order. The dark category set was checked again for colour-blind separation on the dark surface (worst neighbours ΔE 8.8) and every mark clears 3:1. `warn` text on a filled count turns dark (`on-warn`).
- **Inverse things stay inverse.** The toast, the picked category chip and avatars use `ink` with `on-ink`, so they are near-black in light and near-white in dark.
- **Small fixes.** Every colour dot gets a faint `dot-ring`, so a dark espai or category colour still shows. The mark inverts (see Logo). The grey select chevron is one file for both themes.
- **Never** pick a dark value by hand in a screen, use pure black or pure white, or dim an image or chart with an overlay. If something has no token, it needs one.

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
- Prefer borders (`line`) to shadows. `shadow-1` marks the active nav item and the selected segment. `shadow-2` is only for things that float: toasts, the bulk bar, menus. `shadow-3` lifts a phone sheet. In dark, all three pair with a lighter surface.
- Desktop controls are `control` (36 px) or `control-sm` (30 px). On phones, every target is at least `control-lg` (44 px).
- Cap content at `content-max` (1,200 px). A wide screen gets a detail panel, never wider rows. The sidebar is 240 px and never changes shape. Administració is a separate mode with its own sidebar and a way back.

## States

Hover is `surface-2`. A selected row is `primary-soft` with a 3 px `primary-mark` inset bar on its leading edge. Focus is `focus`, never the outline alone. A model suggestion is a `CategoryChip` in its suggested state with the bulb icon, and Enter accepts it.

## Iconography

The system's own 24 px stroke set (1.8 stroke, round caps), in `assets/Icons`. In the app, icons are CSS masks that take the text colour: `<span class="ic ic-home" aria-hidden="true"></span>`, sized `ic-xs` 14, `ic-sm` 16, default 18, `ic-lg` 20, `ic-xl` 24. Icon-only buttons need an `aria-label`. No emoji, no icon fonts.

## Logo

There is no logo yet. The mark in `assets/Logos` (three ledger lines on an ink tile) sits beside the word "Comptabilitat", set in `font-display` 600. Use the mark only at 28–32 px, in the sidebar and the cover. In the app, draw it inline with `background: var(--ink)` and `stroke: var(--surface)`, so it inverts in dark mode (a light tile with dark lines). The file keeps the light-mode inks for favicons.

## Building screens

- Load `components/bundle.css` after the tokens. Put `class="app"` on the page root and set `--espai` there, with `--espai-ui` and `--espai-ui-dark` when the guard changed them. Put `data-theme` on `<html>` when the person chose Clar or Fosc.
- State lives in `.is-*` classes (`is-active`, `is-selected`, `is-suggested`, `is-set`), so a fragment swapped in by HTMX keeps its look.
- Group transactions by day with the day's total, as `TransactionRow` shows. Open details in a side panel, not a new page.
- Wrap wide tables in `tbl-wrap` so they scroll on a phone. Stack the sidebar above the content under 800 px. On a phone, use `TabBar` with Inici, Moviments, Revisa, Previsió and Més.
