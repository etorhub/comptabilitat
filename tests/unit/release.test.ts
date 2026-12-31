import { describe, expect, test } from "bun:test";

import { changesOf, nextVersion, notesOf } from "../../scripts/release.ts";

const next = (current: string, ...titles: string[]) => nextVersion(current, changesOf(titles));

describe("the next version", () => {
  test("a fix moves the last number and a feature the middle one", () => {
    expect(next("0.1.9", "fix: a")).toBe("0.1.10");
    expect(next("0.1.3", "fix: a", "feat(inici): b", "docs: c")).toBe("0.2.0");
  });

  test("a breaking change does not reach 1.0.0 on its own", () => {
    expect(next("0.4.2", "chore!: a")).toBe("0.5.0");
    expect(next("1.4.2", "fix!: a")).toBe("2.0.0");
  });

  test("the other types, and titles from before the format, ask for none", () => {
    expect(
      changesOf(["docs: a", "chore: release v0.2.0", "Informes: b", "Recurrents."]),
    ).toEqual([]);
  });
});

test("the notes list each change once, the breaking ones first", () => {
  const notes = notesOf(changesOf(["fix: one (#1)", "feat!: two (#2)", "feat: three (#3)"]));
  expect(notes).toBe(
    "### Cal fer alguna cosa a mà\n\n- two (#2)\n\n### Novetats\n\n- three (#3)\n\n### Correccions\n\n- one (#1)\n",
  );
});
