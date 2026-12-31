/**
 * A button stretched over its cell needs a cell that holds it.
 *
 * Without `position: relative` around it, the `::after` covers the window and
 * takes every press, the menu's too. It happened in Transferències.
 */

import { expect, test } from "bun:test";
import { join } from "node:path";
import { Glob } from "bun";

const src = join(import.meta.dir, "../../src");
const css = (await Bun.file(join(src, "styles/app.css")).text()).replace(/\/\*.*?\*\//gs, "");

/** The selectors of the rules whose body matches. */
function selectors(body: RegExp): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , rule]) => body.test(rule ?? ""))
    .flatMap(([, list]) => (list ?? "").split(",").map((s) => s.trim()));
}

const holders = selectors(/position: relative/);
const stretched = selectors(/inset: 0;/).filter((s) => s.includes(".m-obre"));

test("the stretch only exists inside a cell that holds it", () => {
  expect(stretched).not.toBeEmpty();
  for (const selector of stretched) {
    const cell = selector.replace(/\s*\.m-obre::after$/, "");
    expect(holders, selector).toContain(cell);
  }
});

test("every button that opens a movement is in one of those cells", async () => {
  const cells = stretched.map((s) => s.split(" ")[0]?.slice(1) ?? "");
  let found = 0;
  for await (const file of new Glob("routes/**/*.ts").scan(src)) {
    const source = await Bun.file(join(src, file)).text();
    for (const { index } of source.matchAll(/class="[^"]*\bm-obre\b/g)) {
      const cell = source.slice(source.lastIndexOf("<td", index), index);
      const classes = /^<td class="([^"]*)"/.exec(cell)?.[1]?.split(" ") ?? [];
      expect(
        classes.some((c) => cells.includes(c)),
        file,
      ).toBe(true);
      found += 1;
    }
  }
  expect(found).toBeGreaterThan(1);
});
