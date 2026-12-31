/**
 * Designs are drawn in light only, so nothing on a board shows a colour that
 * has no dark value. These tests are what shows it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { contrast } from "../../src/lib/espai-color.ts";

const ROOT = join(import.meta.dir, "../..");
const read = (path: string) =>
  readFileSync(join(ROOT, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Tokens = Record<string, string>;

/** The declarations of the first block that opens after `selector`. */
function block(css: string, selector: string, from = 0): Tokens {
  const at = css.indexOf(selector, from);
  if (at < 0) throw new Error(`no block for ${selector}`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  const out: Tokens = {};
  for (const [, name, value] of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    out[name ?? ""] = (value ?? "").replace(/\s+/g, " ").trim();
  }
  return out;
}

const SYSTEM = ':root:not([data-theme="light"])';
const MEDIA = "@media (prefers-color-scheme: dark)";

const tokens = read("docs/design/css/tokens.css");
const light = block(tokens, ':root,[data-theme="light"]');
const dark = block(tokens, '[data-theme="dark"]');
const system = block(tokens, SYSTEM, tokens.indexOf(MEDIA));

const app = read("src/styles/app.css");
const isColour = (value: string) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(value);

describe("every light token has a dark value", () => {
  test("tokens.css: Fosc and Sistema carry the same tokens as Clar", () => {
    expect(Object.keys(light).length).toBeGreaterThan(50);
    expect(Object.keys(dark).toSorted()).toEqual(Object.keys(light).toSorted());
    expect(system).toEqual(dark);
  });

  test("tokens.json gives each theme a dark twin, with the values of tokens.css", () => {
    const json = JSON.parse(read("docs/design/tokens.json")) as {
      color: {
        themes: { id: string }[];
        tokens: { name: string; value: string | Tokens }[];
      };
    };
    const ids = json.color.themes.map((theme) => theme.id);
    for (const id of ids.filter((name) => !name.endsWith("-dark"))) {
      expect(ids).toContain(`${id}-dark`);
    }
    const listed = new Map(json.color.tokens.map((token) => [token.name, token.value]));
    for (const name of Object.keys(light).filter((key) => !key.startsWith("shadow-"))) {
      const value = listed.get(name);
      if (typeof value !== "object") throw new Error(`${name} has no value per theme`);
      expect(Object.keys(value).toSorted()).toEqual([...ids].toSorted());
      expect([name, value.personal, value["personal-dark"]]).toEqual([
        name,
        light[name],
        dark[name],
      ]);
    }
  });

  test("app.css: every colour of the old palette points at a token in the dark", () => {
    const palette = block(app, ":root,\n.main.is-light");
    const colours = Object.keys(palette).filter((name) => isColour(palette[name] ?? ""));
    const chosen = block(app, '[data-theme="dark"]');
    expect(colours.filter((name) => !chosen[name]?.startsWith("var(--"))).toEqual([]);
    expect(block(app, SYSTEM, app.indexOf(MEDIA))).toEqual(chosen);
  });

  test("no rule paints with a colour of its own", () => {
    const rules = app.slice(app.indexOf("\nbody {")) + read("docs/design/css/components.css");
    // Pure white and black stay: a switch's knob, and the ends of a mix.
    const own = [...rules.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((match) =>
      match[0].toLowerCase(),
    );
    expect(own.filter((hex) => !["#fff", "#ffffff", "#000"].includes(hex))).toEqual([]);
  });
});

describe("contrast", () => {
  const surfaces = ["bg", "surface", "surface-2", "surface-overlay"];
  const text: [string, string][] = [
    ...["ink", "ink-2", "ink-3"].flatMap((ink) =>
      surfaces.map((on): [string, string] => [ink, on]),
    ),
    ...["pos", "warn", "neg", "info"].flatMap((state): [string, string][] => [
      [state, "surface"],
      [state, `${state}-soft`],
    ]),
    ...["hivern", "primavera", "estiu", "tardor"].map((season): [string, string] => [
      `segell-${season}`,
      `segell-${season}-soft`,
    ]),
    ["on-ink", "ink"],
    ["pos-on-ink", "ink"],
    ["on-warn", "warn"],
    ["on-ink", "neg"],
    ["info-ink", "info-soft"],
    ["tag-ink", "tag-soft"],
  ];

  for (const [name, theme] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    test(`text reaches 4.5:1 in ${name}`, () => {
      const low = text.filter(([fg, on]) => contrast(theme[fg] ?? "", theme[on] ?? "") < 4.5);
      expect(low).toEqual([]);
    });
  }

  test("categories and charts reach 3:1 on the dark surface", () => {
    // The grid and last year's bars are quiet on purpose.
    const marks = Object.keys(dark).filter(
      (name) => /^(cat|chart)-/.test(name) && !["chart-grid", "chart-previous"].includes(name),
    );
    const low = marks.filter((name) => contrast(dark[name] ?? "", dark.surface ?? "") < 3);
    expect(low).toEqual([]);
  });
});
