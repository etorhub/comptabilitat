/**
 * The sidebar and the `#toast`.
 *
 * Two things the stylesheet knew how to draw and no template ever asked for:
 *
 *   - `.menu a[aria-current="page"]` had its background from day one and
 *     nobody wrote the attribute: the bar did not say where you were,
 *     neither in color nor to a screen reader.
 *   - The `#toast` was born with `aria-live="polite"` and the first toast
 *     replaced it with a `<div id="toast">` without the attribute, so that
 *     from then on there was no live region at all. Now the `#toast`'s
 *     **content** is changed and the container never moves.
 */

import { describe, expect, test } from "bun:test";

import { Layout } from "../../src/components/layout.ts";
import { clearToast, toast } from "../../src/lib/http.ts";
import type { Ledger, LedgerRole, User } from "../../src/db/schema/index.ts";

const user = {
  id: 1,
  email: "algu@exemple.cat",
  fullName: "Algu",
  isAdmin: true,
  isActive: true,
} as User;

const workspace = { id: 7, code: "personal", name: "Personal" } as Ledger;
const workspaces = [
  { ...workspace, role: "owner" as LedgerRole } as Ledger & { role: LedgerRole },
];

async function bar(path: string): Promise<string> {
  return String(
    await Layout({
      title: "Prova",
      user: user,
      csrfToken: "x",
      workspaces,
      workspace,
      path,
      children: "",
    }),
  );
}

/** The `href` of the sidebar link marked as the current page. */
function marked(page: string): string[] {
  const side = page.match(/<nav class="side"[\s\S]*?<\/nav>/)?.[0] ?? "";
  const found: string[] = [];
  for (const tag of side.matchAll(/<a\b[^>]*>/g)) {
    const open = tag[0] ?? "";
    if (!open.includes('aria-current="page"')) continue;
    const href = open.match(/href="([^"]+)"/);
    if (href?.[1]) found.push(href[1]);
  }
  return found;
}

describe("aria-current in the sidebar", () => {
  test("marks the page being viewed, and only one", async () => {
    expect(marked(await bar("/e/personal/moviments"))).toEqual(["/e/personal/moviments"]);
    expect(marked(await bar("/e/personal/configuracio"))).toEqual(["/e/personal/configuracio"]);
  });

  test("the longest path wins, not the first that matches", async () => {
    // «Inici» is `/e/personal`, which is the start of all the others.
    expect(marked(await bar("/e/personal/avisos"))).toEqual(["/e/personal/avisos"]);
    // Recurrents hangs off Previsió.
    expect(marked(await bar("/e/personal/previsio/recurrents"))).toEqual([
      "/e/personal/previsio",
    ]);
    // The dashboard, on its own page, is marked.
    expect(marked(await bar("/e/personal"))).toEqual(["/e/personal"]);
  });

  test("also on the administration screens", async () => {
    const admin = String(
      await Layout({
        title: "Prova",
        user,
        csrfToken: "x",
        workspaces,
        path: "/administracio/bancs",
        admin: true,
        children: "",
      }),
    );
    expect(marked(admin)).toEqual(["/administracio/bancs"]);
  });

  test("a URL belonging to no link marks none", async () => {
    expect(marked(await bar("/contrasenya"))).toEqual([]);
  });

  test("any page is born with the live region", async () => {
    expect(await bar("/e/personal")).toContain('<div id="toast" aria-live="polite">');
  });
});

/**
 * The mobile drawer.
 *
 * It is pure CSS: a hidden checkbox and some `<label>`s pointing at it. If
 * somebody changes the id on one side and not the other, the menu stops
 * opening and nothing breaks —the browser does not complain about a `for`
 * pointing nowhere—, so what is checked here is that both sides say the same.
 */
describe("the sidebar", () => {
  test("the leave button has a name", async () => {
    const page = await bar("/e/personal");

    expect(page).not.toContain('id="xat-obert"');
    expect(page).not.toContain(">Xat<");
    expect(page).toContain("Tanca la sessió");
    expect(page).toContain('hx-post="/aparença"');
    expect(page).toContain("Sistema");
  });

  test("Sistema sets no theme, and Fosc pins the page", async () => {
    const open = async (theme: User["theme"] | undefined) =>
      String(
        await Layout({
          title: "Prova",
          user: { ...user, theme } as User,
          csrfToken: "x",
          workspaces,
          workspace,
          path: "/e/personal",
          legacy: false,
          children: "",
        }),
      );

    expect(await open(undefined)).not.toMatch(/<html[^>]*data-theme/);
    expect(await open("dark")).toContain('<html lang="ca" data-theme="dark">');
    expect(await open("light")).toContain('data-theme="light"');
  });

  test("the counters are not duplicated", async () => {
    // They are out-of-band targets and each id has a single owner: if they
    // were drawn twice, the swap would find only one and the other would be
    // left stuck with the old number. See AGENTS.md.
    const page = await bar("/e/personal");

    expect([...page.matchAll(/id="comptador-revisio"/g)]).toHaveLength(1);
    expect([...page.matchAll(/id="comptador-avisos"/g)]).toHaveLength(1);
  });

  test("the switcher names the workspace", async () => {
    expect(await bar("/e/personal")).toContain("Personal");
  });
});

describe("#toast", () => {
  test("changes the content and not the container", () => {
    // If you return a `<div id="toast">`, the live region goes with it.
    for (const node of [toast("Ha petat"), clearToast()]) {
      expect(String(node)).toContain('hx-swap-oob="innerHTML:#toast"');
      expect(String(node)).not.toContain('id="toast"');
    }
  });

  test("an error interrupts; a confirmation waits its turn", () => {
    expect(String(toast("Ha petat", "error"))).toContain('role="alert"');
    expect(String(toast("Fet", "success"))).toContain('role="status"');
    expect(String(toast("Compte", "info"))).toContain('role="status"');
  });

  test("the message is escaped", () => {
    expect(String(toast("<img src=x onerror=alert(1)>"))).not.toContain("<img");
  });
});
