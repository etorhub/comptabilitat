/**
 * The contrast guard for an espai colour. The hexes are the ones recorded at
 * the bottom of the module; the contrast check is what the screen depends on.
 */

import { describe, expect, test } from "bun:test";

import { contrast, espaiUi } from "../../src/lib/espai-color.ts";

describe("espaiUi", () => {
  test("keeps a colour that already clears white text", () => {
    expect(espaiUi("#2563EB")).toBe("#2563EB");
    expect(espaiUi("#C2410C")).toBe("#C2410C");
  });

  test("darkens a bright colour until white text is readable", () => {
    expect(espaiUi("#0E9384")).toBe("#008475");
    expect(espaiUi("#EAB308")).toBe("#9E6A00");
  });

  test("every result keeps at least the target contrast on white", () => {
    for (const picked of ["#2563EB", "#C2410C", "#0E9384", "#EAB308"]) {
      expect(contrast(espaiUi(picked), "#FFFFFF")).toBeGreaterThanOrEqual(4.6);
    }
  });
});
