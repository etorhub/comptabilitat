/**
 * Appearance: Sistema leaves the page to the device, and an explicit choice
 * pins it. The browser bar follows the same rule.
 */

import { describe, expect, test } from "bun:test";

import { parseTheme, themeAttribute, themeHead } from "../../src/lib/appearance.ts";

describe("parseTheme", () => {
  test("only the three choices survive", () => {
    expect(parseTheme("system")).toBe("system");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme(undefined)).toBe("system");
    expect(parseTheme("")).toBe("system");
    expect(parseTheme("nope")).toBe("system");
  });
});

describe("themeAttribute", () => {
  test("Sistema sets nothing, so there is no flash before the stylesheet", () => {
    expect(themeAttribute("system", false)).toBe("");
  });

  test("an explicit choice pins the page", () => {
    expect(themeAttribute("light", false)).toBe('data-theme="light"');
    expect(themeAttribute("dark", false)).toBe('data-theme="dark"');
  });

  test("an old page stays light whatever was chosen", () => {
    expect(themeAttribute("dark", true)).toBe('data-theme="light"');
    expect(themeAttribute("system", true)).toBe('data-theme="light"');
  });
});

describe("themeHead", () => {
  test("Sistema names both browser colours", () => {
    const head = themeHead("system", false);
    expect(head).toContain('name="color-scheme" content="light dark"');
    expect(head).toContain('content="#F4F5F7" media="(prefers-color-scheme: light)"');
    expect(head).toContain('content="#0E1014" media="(prefers-color-scheme: dark)"');
  });

  test("an explicit choice sends only its own colour", () => {
    expect(themeHead("light", false)).toContain('content="#F4F5F7"');
    expect(themeHead("light", false)).not.toContain("#0E1014");
    expect(themeHead("dark", false)).toContain('content="#0E1014"');
    expect(themeHead("dark", false)).not.toContain("#F4F5F7");
  });

  test("a forced-light page does not darken the browser bar", () => {
    const head = themeHead("dark", true);
    expect(head).toContain('content="light"');
    expect(head).toContain('content="#F4F5F7"');
    expect(head).not.toContain("#0E1014");
  });
});
