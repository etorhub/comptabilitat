/** Sharing out the charges of one merchant among its recurrents. */

import { describe, expect, test } from "bun:test";

import {
  claim,
  groupOf,
  isByAmount,
  signatureByAmount,
  type Charged,
} from "../../src/services/recurring-amount.ts";

const charge = (id: number, bookingDate: string, amount: string): Charged => ({
  id,
  bookingDate,
  amount,
});
const ids = (items: Charged[] | undefined) => items?.map(({ id }) => id);

describe("claim", () => {
  test("a price that goes up little by little is followed back and forth", () => {
    const items = ["100", "115", "132", "151", "174"].map((amount, i) =>
      charge(i, `2026-0${i + 1}-10`, `-${amount}.00`),
    );
    const { taken, rest } = claim(items, [
      { key: "a", expected: "-132.00", charges: [items[2] as Charged] },
    ]);
    expect(ids(taken.get("a"))).toEqual([0, 1, 2, 3, 4]);
    expect(rest).toEqual([]);
  });

  test("between two, the closest amount wins; out of reach, nobody", () => {
    const items = [
      charge(1, "2026-02-01", "-100.00"),
      charge(2, "2026-02-02", "-112.00"),
      charge(3, "2026-02-03", "-60.00"),
    ];
    const { taken, rest } = claim(items, [
      { key: "a", expected: "-98.00", charges: [] },
      { key: "b", expected: "-115.00", charges: [] },
    ]);
    expect([ids(taken.get("a")), ids(taken.get("b")), ids(rest)]).toEqual([[1], [2], [3]]);
  });

  test("what one already has stays, whatever its amount", () => {
    const item = charge(1, "2026-02-01", "-5.00");
    const { taken } = claim([item], [{ key: "a", expected: "-100.00", charges: [item] }]);
    expect(ids(taken.get("a"))).toEqual([1]);
  });
});

test("the signature says its group and how it follows it", () => {
  const own = signatureByAmount("c1|m2|out", "t9");
  expect([groupOf(own), isByAmount(own)]).toEqual(["c1|m2|out", true]);
  expect([groupOf("c1|m2|out"), isByAmount("c1|m2|out")]).toEqual(["c1|m2|out", false]);
});
