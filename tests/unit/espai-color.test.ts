/**
 * The contrast guard for an espai colour. The hexes are the ones recorded at
 * the bottom of the module; the contrast check is what the screen depends on.
 */

import { describe, expect, test } from "bun:test";

import {
  colorNearState,
  contrast,
  DARK_SURFACE,
  espaiStyle,
  espaiUi,
  espaiUiDark,
} from "../../src/lib/espai-color.ts";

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

describe("espaiUiDark", () => {
  test("keeps a fill that already shows on the dark page", () => {
    expect(espaiUiDark("#2563EB")).toBe("#2563EB");
    expect(espaiUiDark("#0C7C70")).toBe("#0C7C70");
  });

  test("lifts a very dark pick until the fill shows", () => {
    expect(espaiUiDark("#1E3A8A")).toBe("#3F60B4");
    expect(espaiUiDark("#000000")).toBe("#656565");
    expect(espaiUiDark("#7F1D1D")).toBe("#A8443F");
  });

  test("keeps white text readable and the fill visible on the dark surface", () => {
    for (const picked of ["#2563EB", "#0C7C70", "#1E3A8A", "#000000", "#7F1D1D"]) {
      const fill = espaiUiDark(picked);
      expect(contrast(fill, "#FFFFFF")).toBeGreaterThanOrEqual(4.6);
      expect(contrast(fill, DARK_SURFACE)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("espaiStyle", () => {
  test("writes the three variables, with the dark fill computed from the stored one", () => {
    expect(espaiStyle("#2563EB", "#2563EB")).toBe(
      "--espai:#2563EB;--espai-ui:#2563EB;--espai-ui-dark:#2563EB",
    );
    expect(espaiStyle("#1E3A8A", "#1E3A8A")).toContain("--espai-ui-dark:#3F60B4");
  });

  test("refuses a value that is not a hex colour", () => {
    expect(espaiStyle("red; } body { display:none")).toBe("");
    expect(espaiStyle("#2563EB", "red")).toBe("");
    expect(espaiStyle(undefined, "#2563EB")).toBe("");
  });
});

describe("colorNearState", () => {
  test("names the state a picked colour could be taken for, bright or dark", () => {
    for (const red of ["#FF0000", "#B42318", "#7F1D1D"])
      expect(colorNearState(red)).toBe("neg");
    for (const amber of ["#F59E0B", "#946200"]) expect(colorNearState(amber)).toBe("warn");
    for (const green of ["#22C55E", "#0D7A4F"]) expect(colorNearState(green)).toBe("pos");
  });

  test("leaves the design's swatches and the greys alone", () => {
    for (const picked of [
      "#2563EB",
      "#C2410C",
      "#0E9384",
      "#7C3AED",
      "#475569",
      "#000000",
      "#FFFFFF",
    ]) {
      expect(colorNearState(picked)).toBeNull();
    }
  });
});
