import { describe, expect, test } from "bun:test";

import { onDay } from "../../src/lib/format.ts";

describe("onDay", () => {
  test("the article agrees with the number", () => {
    expect(onDay("2027-01-10")).toBe("el 10 de gener");
    expect(onDay("2027-04-01", "del")).toMatch(/^de l'1 d.abril$/);
    expect(onDay("2027-05-11")).toBe("l'11 de maig");
  });
});
