import { describe, expect, test } from "bun:test";

import { isConventional } from "../../scripts/commit-format.ts";

describe("commit titles", () => {
  test.each([
    "feat: show the version in the user menu",
    "fix(previsio): count the last day of the month",
    "feat!: drop the old addresses",
    "chore(master): release 0.1.0",
  ])("accepts %p", (title) => {
    expect(isConventional(title)).toBe(true);
  });

  test.each([
    "Do not join movements that only share a reused bank reference",
    "Informes: leave transfers out",
    "Feat: with a capital",
    "feat:no space",
    "feat: ",
    "feature: not a type",
  ])("rejects %p", (title) => {
    expect(isConventional(title)).toBe(false);
  });
});
