/**
 * The stamps of Estalvi: one drawing for each month.
 *
 * They are inline SVG and not files because they take the colour of their
 * season from the tokens, in light and in dark.
 */

import { html, raw } from "hono/html";

import type { Html } from "../lib/html.ts";
import { monthName, rounded } from "../lib/format.ts";
import type { MoneyString } from "../lib/money.ts";

/** Drawn on a 64 by 64 grid, January first. */
const MOTIFS = [
  // the Three Kings' crown
  `<path d="M12 45L8 21L22 33L32 13L42 33L56 21L52 45Z" class="ple"/>
    <path d="M13 53H51" class="linia"/>
    <circle cx="8" cy="17" r="2.6" class="punt"/>
    <circle cx="32" cy="9" r="2.6" class="punt"/>
    <circle cx="56" cy="17" r="2.6" class="punt"/>`,
  // the Carnival mask
  `<path d="M6 28C14 20 26 22 32 28C38 22 50 20 58 28C58 42 48 48 40 44C36 42 34 38 32 38C30 38 28 42 24 44C16 48 6 42 6 28Z" class="ple"/>
    <path d="M15 32C18 28 24 29 26 33C22 37 17 36 15 32Z" class="linia"/>
    <path d="M49 32C46 28 40 29 38 33C42 37 47 36 49 32Z" class="linia"/>
    <path d="M51 21C52 14 55 9 60 7M45 21C45 14 47 9 51 5" class="linia"/>`,
  // the almond blossom
  `<ellipse cx="32" cy="15" rx="6.4" ry="8.6" transform="rotate(0 32 27)" class="ple"/>
    <ellipse cx="32" cy="15" rx="6.4" ry="8.6" transform="rotate(72 32 27)" class="ple"/>
    <ellipse cx="32" cy="15" rx="6.4" ry="8.6" transform="rotate(144 32 27)" class="ple"/>
    <ellipse cx="32" cy="15" rx="6.4" ry="8.6" transform="rotate(216 32 27)" class="ple"/>
    <ellipse cx="32" cy="15" rx="6.4" ry="8.6" transform="rotate(288 32 27)" class="ple"/>
    <circle cx="32" cy="27" r="3.4" class="punt"/>
    <path d="M32 40V60M32 54C37 47 44 47 47 49C43 56 37 57 32 54" class="linia"/>`,
  // the Sant Jordi rose
  `<path d="M17 17C16 32 23 40 32 40C41 40 48 32 47 17C43 20 40 18 38 12C35 16 29 16 26 12C24 18 21 20 17 17Z" class="ple"/>
    <path d="M24 24C25 33 39 33 40 24M28 22C29 27 35 27 36 22" class="linia"/>
    <path d="M32 40V61M32 54C26 46 19 47 16 49C20 56 26 58 32 54M32 58C38 50 45 51 48 53" class="linia"/>`,
  // cherries
  `<circle cx="20" cy="47" r="10" class="ple"/>
    <circle cx="44" cy="49" r="10" class="ple"/>
    <path d="M20 37C22 25 30 14 40 8C42 16 44 27 44 39" class="linia"/>
    <path d="M40 8C47 3 56 6 59 13C51 18 43 16 40 8Z" class="ple"/>`,
  // the Sant Joan bonfire
  `<path d="M32 5C36 15 48 21 46 35C45 43 39 47 32 47C25 47 19 43 18 35C17 28 22 25 24 19C28 21 29 25 29 28C33 21 34 13 32 5Z" class="ple"/>
    <path d="M32 47C27 45 26 39 32 32C38 39 37 45 32 47" class="linia"/>
    <path d="M13 59L51 51M13 51L51 59" class="linia"/>`,
  // sun and waves
  `<path d="M18 35A14 14 0 0 1 46 35Z" class="ple"/>
    <path d="M32 9V15M11 16L15 20M53 16L49 20M5 33H11M53 33H59" class="linia"/>
    <path d="M6 46q6.5-6 13 0t13 0t13 0t13 0M6 56q6.5-6 13 0t13 0t13 0t13 0" class="linia"/>`,
  // a watermelon slice
  `<path d="M6 20H58A26 26 0 0 1 6 20Z" class="ple"/>
    <path d="M13 20A19 19 0 0 0 51 20" class="linia"/>
    <path d="M24 26V28.5M32 31V33.5M40 26V28.5" class="linia"/>`,
  // grapes
  `<circle cx="17" cy="24" r="5" class="ple"/>
    <circle cx="27" cy="24" r="5" class="ple"/>
    <circle cx="37" cy="24" r="5" class="ple"/>
    <circle cx="47" cy="24" r="5" class="ple"/>
    <circle cx="22" cy="33" r="5" class="ple"/>
    <circle cx="32" cy="33" r="5" class="ple"/>
    <circle cx="42" cy="33" r="5" class="ple"/>
    <circle cx="27" cy="42" r="5" class="ple"/>
    <circle cx="37" cy="42" r="5" class="ple"/>
    <circle cx="32" cy="51" r="5" class="ple"/>
    <path d="M32 18V7" class="linia"/>
    <path d="M32 10C37 3 46 4 49 9C44 15 37 15 32 10Z" class="ple"/>`,
  // a mushroom
  `<path d="M7 34C7 18 20 9 32 9C44 9 57 18 57 34C44 39 20 39 7 34Z" class="ple"/>
    <path d="M25 37.5C26 46 24 52 21 57H43C40 52 38 46 39 37.5" class="linia"/>
    <circle cx="23" cy="24" r="2.8" class="punt"/>
    <circle cx="37" cy="19" r="2.4" class="punt"/>
    <circle cx="45" cy="28" r="2.4" class="punt"/>`,
  // a chestnut
  `<path d="M32 6C34 13 40 15 46 19C57 27 57 44 46 52C38 57 26 57 18 52C7 44 7 27 18 19C24 15 30 13 32 6Z" class="ple"/>
    <path d="M12 45C22 38 42 38 52 45M24 28C25 25 27 23 30 22" class="linia"/>`,
  // the tió
  `<path d="M46 27H17C5 27 5 49 17 49H46" class="ple"/>
    <ellipse cx="46" cy="38" rx="11" ry="11" class="linia"/>
    <circle cx="42" cy="36" r="1.6" class="punt"/>
    <circle cx="50" cy="36" r="1.6" class="punt"/>
    <path d="M42 42q4 3.4 8 0" class="linia"/>
    <path d="M37 30C36 17 46 11 53 14C58 16 60 21 58 25" class="ple"/>
    <circle cx="58" cy="27" r="2.4" class="punt"/>
    <path d="M17 49L13 59M31 49L33 59M14 38H22" class="linia"/>`,
] as const;

const SEASONS = ["hivern", "primavera", "estiu", "tardor"] as const;

const monthNumber = (month: string) => Number(month.slice(5, 7));

function motif(month: string, transform: string): Html {
  const drawing = MOTIFS[monthNumber(month) - 1] ?? "";
  return html`<g class="segell-dibuix" transform="${transform}">${raw(drawing)}</g>` as Html;
}

const name = (month: string) => monthName(`${month}-01`);

export function Stamp(props: {
  month: string;
  saved: MoneyString;
  challengesMet: number;
  /** It has just been put: it lands with a short press. */
  pressed?: boolean;
}): Html {
  const { month, saved, challengesMet, pressed = false } = props;
  const season = SEASONS[Math.floor((monthNumber(month) % 12) / 3)] ?? "hivern";
  const amount = rounded(saved);
  const met =
    challengesMet === 0
      ? ""
      : challengesMet === 1
        ? ", 1 repte complert"
        : `, ${challengesMet} reptes complerts`;

  return html`<svg
    class="segell segell-${season}${pressed ? " is-posat" : ""}"
    viewBox="0 0 120 148"
    role="img"
    aria-label="Segell de ${name(month)}: ${amount} estalviats${met}"
  >
    <rect class="segell-paper" x="2" y="2" width="116" height="144" />
    <rect class="segell-dents" x="2" y="2" width="116" height="144" />
    <rect class="segell-marc" x="10.5" y="10.5" width="99" height="127" rx="1.5" />
    <text class="segell-import" x="17" y="27" font-size="${amount.length > 7 ? "13" : "16.5"}">
      ${amount}
    </text>
    ${Array.from(
      { length: challengesMet },
      (_, index) =>
        html`<path class="punt" d="M${String(99 - index * 11)} 17.5l4 4l-4 4l-4-4z" />`,
    )}
    ${motif(month, "translate(25 39) scale(1.1)")}
    <text class="segell-mes" x="60" y="127">${name(month)}</text>
  </svg>` as Html;
}

/** A month without a stamp: a dashed outline that says why. */
export function StampSlot(props: {
  month: string;
  /** «en joc», «per posar», «760 €». Empty when there is nothing to say yet. */
  label?: string;
  detail?: string;
  /** Shows the drawing that could be won, in grey. */
  ghost?: boolean;
}): Html {
  const { month, label = "", detail = "", ghost = false } = props;
  const text = [label, detail].filter(Boolean).join(", ");
  return html`<svg
    class="segell segell-buit${ghost ? " is-viu" : ""}"
    viewBox="0 0 120 148"
    role="img"
    aria-label="${name(month)}${text ? `: ${text}` : ""}"
  >
    <rect class="segell-contorn" x="5" y="5" width="110" height="138" rx="4" />
    ${ghost ? motif(month, "translate(29 38) scale(.97)") : ""}
    ${label ? html`<text class="segell-mes" x="60" y="${ghost ? "27" : "70"}">${label}</text>` : ""}
    ${detail ? html`<text class="segell-mes" x="60" y="88">${detail}</text>` : ""}
    <text class="segell-mes" x="60" y="127">${name(month)}</text>
  </svg>` as Html;
}
