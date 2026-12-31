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

import { Layout, type SidebarEspai } from "../../src/components/layout.ts";
import { TransactionsPage } from "../../src/routes/transactions/transactions.page.ts";
import { transactionFiltersSchema } from "../../src/routes/transactions/transactions.schema.ts";
import { html } from "hono/html";
import type { Html } from "../../src/lib/html.ts";
import { clearToast, toast } from "../../src/lib/http.ts";
import { balance } from "../../src/lib/format.ts";
import { VERSION } from "../../src/lib/version.ts";
import type { SwitcherFacts } from "../../src/lib/switcher.ts";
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
  { ...workspace, role: "admin" as LedgerRole } as Ledger & { role: LedgerRole },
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

  test("a query string does not move the mark to Resum", async () => {
    const page = await bar("/e/personal/moviments?vista=revisar");
    expect(page).toMatch(/href="\/e\/personal\/moviments"\s+aria-current="page"/);
  });

  test("the longest path wins, not the first that matches", async () => {
    // «Resum» is `/e/personal`, which is the start of all the others.
    expect(marked(await bar("/e/personal/avisos"))).toEqual(["/e/personal/avisos"]);
    // Recurrents hangs off Previsió.
    expect(marked(await bar("/e/personal/previsio/recurrents"))).toEqual([
      "/e/personal/previsio",
    ]);
    // The dashboard, on its own page, is marked.
    expect(marked(await bar("/e/personal"))).toEqual(["/e/personal"]);
  });

  test("the brand is the link to Inici, and marked only there", async () => {
    const home = String(
      await Layout({
        title: "Inici",
        user,
        csrfToken: "x",
        workspaces,
        path: "/",
        children: "",
      }),
    );
    expect(marked(home)).toEqual(["/"]);
    // Outside an espai, the menu is the espais.
    expect(home).toContain('href="/e/personal"');
    expect(home).not.toContain("/e/personal/moviments");
    expect(await bar("/e/personal")).toContain('href="/"');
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
    expect(marked(await bar("/e/personal/etiquetes/vacances"))).toEqual([]);
    expect(marked(await bar("/contrasenya"))).toEqual([]);
  });

  test("any page is born with the live region", async () => {
    expect(await bar("/e/personal")).toContain('<div id="toast" aria-live="polite">');
  });
});

/**
 * On a phone the sidebar is a popover. If somebody changes its id on one side
 * and not the other, the menu stops opening and nothing breaks, so what is
 * checked here is that both sides say the same.
 */
describe("the sidebar", () => {
  test("Administració is a named icon beside the person, not a menu entry", async () => {
    const page = await bar("/e/personal");
    expect(page.match(/href="\/administracio"/g)).toHaveLength(1);
    const who = /<div class="side-who">[\s\S]*?<\/div>/.exec(page)?.[0] ?? "";
    expect(who).toMatch(/href="\/administracio"[^>]*aria-label="Administració"/);
  });

  test("the leave button has a name", async () => {
    const page = await bar("/e/personal");

    expect(page).not.toContain('id="xat-obert"');
    expect(page).not.toContain(">Xat<");
    expect(page).toContain("Tanca la sessió");
    expect(page).toContain('hx-post="/aparença"');
    expect(page).toContain("Sistema");
  });

  test("the leave button sends its form", async () => {
    // `Button` is `type="button"` unless told otherwise, and that sends nothing.
    const page = await bar("/e/personal");
    const forms = page.match(/<form hx-post="\/sortida"[\s\S]*?<\/form>/g) ?? [];
    expect(forms).toHaveLength(1);
    for (const form of forms) expect(form).toContain('type="submit"');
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

  test("an old body stays light and the sidebar follows the theme", async () => {
    const page = String(
      await Layout({
        title: "Prova",
        user: { ...user, theme: "dark" } as User,
        csrfToken: "x",
        workspaces,
        workspace,
        path: "/e/personal",
        children: "",
      }),
    );

    expect(page).toContain('<html lang="ca" data-theme="dark">');
    expect(page).toMatch(/<main[^>]*class="main is-light"[^>]*data-theme="light"/);
  });

  test("the counters are not duplicated", async () => {
    // They are out-of-band targets and each id has a single owner: if they
    // were drawn twice, the swap would find only one and the other would be
    // left stuck with the old number. See AGENTS.md.
    const page = await bar("/e/personal");

    expect([...page.matchAll(/id="comptador-revisio"/g)]).toHaveLength(1);
    expect([...page.matchAll(/id="comptador-avisos"/g)]).toHaveLength(1);
  });

  test("the phone bar opens the sidebar, which counts what the other espais have", async () => {
    const page = String(
      await Layout({
        title: "Prova",
        user: { ...user, isAdmin: false } as User,
        csrfToken: "x",
        workspace,
        workspaces: [
          { ...workspaces[0], role: "editor", toReview: 4 } as SidebarEspai,
          {
            id: 8,
            code: "pardals",
            name: "Pardals",
            role: "viewer",
            toReview: 7,
          } as SidebarEspai,
        ],
        path: "/e/personal/moviments?vista=revisar",
        toReview: 4,
        children: "",
      }),
    );
    expect(page).toContain('id="menu" popover');
    // Two in the bar, and the one that closes it.
    expect(page.match(/popovertarget="menu"/g)).toHaveLength(3);
    expect(page).toContain('aria-label="7 per revisar"');
    // The open one is on Moviments, where a swap updates it, and nowhere else.
    expect(page.match(/aria-label="4 per revisar"/g)).toHaveLength(1);
    expect(page).not.toContain("/administracio");
    expect(page).not.toContain("/configuracio");
  });

  test("the switcher names the workspace", async () => {
    expect(await bar("/e/personal")).toContain("Personal");
  });

  test("each espai shows its dot, name and balance, and Cerca opens the search", async () => {
    const personal: SwitcherFacts = {
      accountName: "Compte Personal",
      accountCount: 1,
      total: "2840.00",
    };
    const pardals: SwitcherFacts = {
      accountName: null,
      accountCount: 2,
      total: "120.50",
    };
    const page = String(
      await Layout({
        title: "Prova",
        user,
        csrfToken: "x",
        workspace: { ...workspace, color: "#2563EB" } as Ledger,
        workspaces: [
          {
            ...workspace,
            color: "#2563EB",
            role: "admin" as LedgerRole,
            switcher: personal,
          },
          {
            id: 8,
            code: "pardals",
            name: "Pardals",
            color: "#C2410C",
            role: "viewer" as LedgerRole,
            switcher: pardals,
          } as Ledger & { role: LedgerRole; switcher: SwitcherFacts },
        ],
        path: "/e/personal",
        toReview: 7,
        newAlerts: 2,
        children: "",
      }),
    );

    expect(page).toContain("background:var(--espai)");
    expect(page).toContain("background:#2563EB");
    expect(page).toContain("background:#C2410C");
    expect(page).toContain("Compte Personal");
    expect(page).toContain(balance("2840.00"));
    expect(page).toContain("Pardals");
    expect(page).toContain("2 comptes");
    expect(page).toContain(balance("120.50"));
    expect(page).toContain('href="/e/personal/moviments?cerca="');
    expect(page).toContain(">Cerca<");
    expect(page).toContain("Ctrl K");
    expect(page).toContain('class="count"');
    expect(page).not.toContain("is-primary");
    expect(page).toContain('class="count is-warn"');
    expect(page).toContain('aria-label="7 per revisar"');
    expect(page).toContain('aria-label="2 avisos pendents"');
  });

  test("administration drops the switcher and the search entry", async () => {
    const admin = String(
      await Layout({
        title: "Prova",
        user,
        csrfToken: "x",
        workspaces,
        path: "/administracio",
        admin: true,
        children: "",
      }),
    );
    expect(admin).not.toContain("espai-switch");
    expect(admin).not.toContain("cmdk");
    expect(admin).toContain('class="app is-admin"');
    expect(admin).toContain('href="/e/personal"');
  });
});

describe("Cerca opens the existing search", () => {
  test("an empty cerca query puts the cursor in the search field", async () => {
    const filters = transactionFiltersSchema.parse({});
    const open = String(
      await TransactionsPage({
        code: "personal",
        list: html`` as Html,
        groups: [],
        accountList: [],
        filters,
        openSearch: true,
      }),
    );
    const closed = String(
      await TransactionsPage({
        code: "personal",
        list: html`` as Html,
        groups: [],
        accountList: [],
        filters,
      }),
    );
    expect(open).toContain("autofocus");
    expect(closed).not.toContain("autofocus");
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

test("the user menu says which version is running", async () => {
  const foot = (await bar("/e/personal/moviments")).match(
    /<div class="side-foot">[\s\S]*?<\/nav>/,
  );
  expect(foot?.[0]).toContain(`v${VERSION}`);
});
