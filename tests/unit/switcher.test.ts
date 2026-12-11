/**
 * The line under an espai's name in the switcher.
 *
 * Sums stay in Decimal. A balance the bank has not reported is skipped, not
 * turned into zero.
 */

import { describe, expect, test } from "bun:test";

import { summariseSwitcher } from "../../src/lib/switcher.ts";

describe("summariseSwitcher", () => {
  test("one account keeps its name and its balance", () => {
    expect(summariseSwitcher([{ name: "Compte Personal", amount: "2840.00" }])).toEqual({
      accountName: "Compte Personal",
      accountCount: 1,
      total: "2840.00",
    });
  });

  test("several accounts add up and drop the single name", () => {
    expect(
      summariseSwitcher([
        { name: "Corrent", amount: "10.10" },
        { name: "Estalvi", amount: "0.20" },
      ]),
    ).toEqual({
      accountName: null,
      accountCount: 2,
      total: "10.30",
    });
  });

  test("a missing balance is left out", () => {
    expect(
      summariseSwitcher([
        { name: "Corrent", amount: null },
        { name: "Estalvi", amount: "15.00" },
      ]),
    ).toEqual({
      accountName: null,
      accountCount: 2,
      total: "15.00",
    });
  });

  test("no accounts means no line", () => {
    expect(summariseSwitcher([])).toEqual({
      accountName: null,
      accountCount: 0,
      total: null,
    });
  });
});
