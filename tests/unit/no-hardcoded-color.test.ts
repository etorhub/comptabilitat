/**
 * A painted colour in a template has to be a token, or it stays light in
 * dark mode. Stored colours (a category, an espai, a schema default) are
 * data and are not in these files. The card mark and a swatch are the
 * exceptions: their colours are the thing being shown.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const ROOT = join(import.meta.dir, "../..");

/** Mastercard circles. A brand mark, not a theme colour. */
const ALLOWED = new Set(["#eb001b", "#f79e1b", "#ff5f00"]);

const COLOR =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b|rgba?\(|hsla?\(/g;

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, acc);
    else if (name.endsWith(".ts")) acc.push(path);
  }
  return acc;
}

function templates(): string[] {
  const components = walk(join(ROOT, "src/components"));
  const routes = walk(join(ROOT, "src/routes")).filter(
    (path) => path.endsWith(".fragment.ts") || path.endsWith(".page.ts"),
  );
  return [...components, ...routes];
}

describe("no hard-coded colour", () => {
  test("templates and components paint with tokens", () => {
    const hits: string[] = [];
    for (const path of templates()) {
      const lines = readFileSync(path, "utf8").split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (line.includes("swatch")) continue;
        for (const match of line.matchAll(COLOR)) {
          const found = match[0] ?? "";
          if (ALLOWED.has(found.toLowerCase())) continue;
          const rel = path.slice(ROOT.length + 1);
          hits.push(`${rel}:${i + 1}: ${found}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
