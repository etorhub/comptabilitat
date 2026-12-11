// Contrast guard for the espai colour, light and dark.
// Store both values when an espai's colour is saved:
//   espai.color   = what the person picked (identity: dots, chips)
//   espai.colorUi = espaiUi(espai.color)  (fills under white text, light mode)
// The dark-mode fill is computed when the page renders, so it needs no column:
//   <body class="app" style={espaiStyle(espai.color, espai.colorUi)}>
// No dependencies. Moves lightness in OKLab (same hue and chroma) until white
// text reaches the target contrast and, in dark mode, until the fill shows
// on the dark page.

type RGB = [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (c: number) => Math.min(1, Math.max(0, c));

export function hexToRgb(hex: string): RGB {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((x) => x + x)
          .join("")
      : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as RGB;
}

export function rgbToHex(rgb: RGB): string {
  return (
    "#" +
    rgb
      .map((c) =>
        Math.round(clamp01(c) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
      .toUpperCase()
  );
}

export function luminance(rgb: RGB): number {
  const r = toLinear(rgb[0]);
  const g = toLinear(rgb[1]);
  const b = toLinear(rgb[2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const la = luminance(hexToRgb(a));
  const lb = luminance(hexToRgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function toOklab(rgb: RGB): RGB {
  const r = toLinear(rgb[0]);
  const g = toLinear(rgb[1]);
  const b = toLinear(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: RGB): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => toGamma(clamp01(c))) as RGB;
}

/** The colour to use under white text: the picked colour if it already passes, else a darker one of the same hue. */
export function espaiUi(picked: string, min = 4.6): string {
  if (contrast(picked, "#FFFFFF") >= min) return picked.toUpperCase();
  const [L, a, b] = toOklab(hexToRgb(picked));
  for (let l = L; l > 0; l -= 0.005) {
    const candidate = rgbToHex(fromOklab([l, a, b]));
    if (contrast(candidate, "#FFFFFF") >= min) return candidate;
  }
  return "#14161B";
}

/** The dark page surface (tokens.json `surface` in dark). */
export const DARK_SURFACE = "#15181D";

const HEX = /^#([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/;

/**
 * The fill for dark mode. Same rule as espaiUi (white text at `min` or more), plus a second one:
 * a very dark pick is lifted until the fill reaches `minSurface` against the dark surface,
 * so a navy or black espai still has visible buttons. If both can't hold, white-text contrast wins.
 */
export function espaiUiDark(
  picked: string,
  min = 4.6,
  surface = DARK_SURFACE,
  minSurface = 3,
): string {
  const base = espaiUi(picked, min);
  if (contrast(base, surface) >= minSurface) return base;
  const [L, a, b] = toOklab(hexToRgb(base));
  let out = base;
  for (let l = L + 0.005; l < 1; l += 0.005) {
    const candidate = rgbToHex(fromOklab([l, a, b]));
    if (contrast(candidate, "#FFFFFF") < min) break;
    out = candidate;
    if (contrast(candidate, surface) >= minSurface) break;
  }
  return out;
}

/**
 * The style attribute for the page root, or any `.app` wrapper.
 * Empty when a value is not a hex colour, so a bad row cannot inject CSS.
 */
export function espaiStyle(
  color: string | null | undefined,
  colorUi?: string | null,
): string {
  if (!color || !HEX.test(color)) return "";
  const ui = colorUi == null || colorUi === "" ? espaiUi(color) : colorUi;
  if (!HEX.test(ui)) return "";
  return `--espai:${color};--espai-ui:${ui};--espai-ui-dark:${espaiUiDark(ui)}`;
}

// Expected results (same algorithm, run in Python; good unit-test cases):
//   espaiUi('#2563EB') === '#2563EB'   5.2:1, unchanged (Personal)
//   espaiUi('#C2410C') === '#C2410C'   5.2:1, unchanged (Pardals)
//   espaiUi('#0E9384') === '#008475'   raw is 3.8:1 (Calella; the mockups used a hand-picked #0C7C70)
//   espaiUi('#EAB308') === '#9E6A00'   a light yellow becomes a dark gold
//   espaiUiDark('#2563EB') === '#2563EB'   5.2:1 with white, 3.4:1 on the dark surface: unchanged
//   espaiUiDark('#0C7C70') === '#0C7C70'   Calella's stored fill: 5.1:1 and 3.5:1, unchanged
//   espaiUiDark('#1E3A8A') === '#3F60B4'   navy is 1.7:1 on the dark page, lifted to 3.0:1
//   espaiUiDark('#000000') === '#656565'   black is lifted to a mid grey
//   espaiUiDark('#7F1D1D') === '#A8443F'   wine
// Floating-point details can move a result by one step; test with contrast() >= 4.6 rather than exact hex if that bites.

/** Fixed state colours from tokens.css. A picked espai colour should not sit on top of these. */
const STATE_COLORS = {
  neg: "#B42318",
  pos: "#0D7A4F",
  warn: "#946200",
} as const;

/**
 * When the colour someone picked is close to a state colour, the settings
 * form says so. Distance is Euclidean in sRGB, on a 0–1 scale.
 */
export function colorNearState(picked: string): keyof typeof STATE_COLORS | null {
  const rgb = hexToRgb(picked);
  if (rgb.some((channel) => Number.isNaN(channel))) return null;
  let closest: keyof typeof STATE_COLORS | null = null;
  let best = 0.22;
  for (const name of Object.keys(STATE_COLORS) as (keyof typeof STATE_COLORS)[]) {
    const other = hexToRgb(STATE_COLORS[name]);
    const distance = Math.hypot(rgb[0] - other[0], rgb[1] - other[1], rgb[2] - other[2]);
    if (distance < best) {
      best = distance;
      closest = name;
    }
  }
  return closest;
}
