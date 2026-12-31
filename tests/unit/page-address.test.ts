import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Glob } from "bun";

import { localPath, pageOfFragment } from "../../src/lib/page-address.ts";

describe("the page of a fragment", () => {
  test.each([
    ["/e/pardals/moviments/2315/fragment/traspas", "/e/pardals/moviments"],
    ["/e/pardals/moviments/fragment/taula", "/e/pardals/moviments"],
    ["/e/pardals/etiquetes/vacances/fragment/taula", "/e/pardals/etiquetes/vacances"],
    ["/e/pardals/estalvi/fragment/objectiu/historia", "/e/pardals/estalvi"],
    ["/e/pardals/fragment/saldo-previst", "/e/pardals"],
    ["/feines/fragment/execucio/7", "/feines"],
    ["/e/pardals/cerca", "/e/pardals"],
  ])("%s belongs to %s", (fragment, page) => {
    expect(pageOfFragment(fragment)).toBe(page);
  });

  test.each(["/", "/e/pardals/moviments", "/e/pardals/etiquetes/fragment", "/cerca"])(
    "%s is not a fragment",
    (path) => {
      expect(pageOfFragment(path)).toBeNull();
    },
  );

  test("never leads to another website", () => {
    expect(pageOfFragment("//altre.example/fragment/x")).toBe("/");
    expect(localPath("//altre.example")).toBe("/");
    expect(localPath("/\\altre.example")).toBe("/");
    expect(localPath("https://altre.example")).toBe("/");
    expect(localPath(undefined)).toBe("/");
  });

  // Without `/fragment/` in it, nothing recognises the address.
  test("every GET that answers with a fragment is recognised", async () => {
    const root = join(import.meta.dir, "../../src/routes");
    const odd: string[] = [];
    for await (const file of new Glob("**/*.routes.ts").scan(root)) {
      const source = await Bun.file(join(root, file)).text();
      const blocks = source.split(/^(?=\w+\.(?:get|post|patch|put|delete)\()/m).slice(1);
      for (const block of blocks) {
        const path = /^\w+\.get\(\s*"([^"]*)"/.exec(block)?.[1];
        if (path === undefined || path.includes("/fragment/")) continue;
        const handler = block.slice(0, block.indexOf("\n});"));
        if (/\bfragment\(/.test(handler)) odd.push(`${file} ${path}`);
      }
    }
    expect(odd).toEqual(["search/search.routes.ts /"]);
  });
});
