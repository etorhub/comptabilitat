/**
 * The HTMX contract, checked on every page of the application.
 *
 * The `htmx-contract` package knows how to find the problems; this brings them to it. The
 * difference matters: a tool that has to be called by hand is a tool somebody
 * will not call, and the four bugs that motivated it happened precisely because
 * the step that would have caught them —opening it in the browser— is skipped.
 *
 * Two things, then:
 *
 *   1. Every page the application knows how to serve goes through `checkDocument()`.
 *   2. **The `Pages` table here has to cover all of `src/routes/`**, and there
 *      is a test that checks it. Adding a resource without an entry here fails
 *      CI, the only way this survives whoever does not read `AGENTS.md`.
 *
 * A database is needed: the pages are really requested, with the sample data.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { checkDocument, formatViolations } from "htmx-contract";
import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  balances,
  bankConnections,
  categories,
  ledgers,
  merchants,
  recurringSeries,
  rules,
  syncRuns,
  transactions,
  userLedgerPermissions,
  users,
} from "../src/db/schema/index.ts";
import { app } from "../src/server.ts";
import { fillForTests } from "../src/services/demo.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

/**
 * The pages, and which resource they belong to.
 *
 * The `resource` is the name of the directory in `src/routes/`. It is used by the
 * coverage test at the end: without it, the table could fall behind with
 * nothing to say so.
 */
const Pages: { resource: string; url: string; what: string }[] = [
  { resource: "auth", url: "/contrasenya", what: "canvi de contrasenya" },
  { resource: "home", url: "/", what: "inici" },
  { resource: "analytics", url: "/e/personal", what: "resum de l'espai" },
  { resource: "analytics", url: "/e/personal/informes", what: "informes" },
  {
    resource: "analytics",
    url: "/e/personal/informes?sortida=espai&etiquetes=vacances",
    what: "informes, amb una sortida oberta i una etiqueta",
  },
  {
    resource: "analytics",
    url: "/e/pardals?sortida=altres",
    what: "resum, amb una sortida oberta",
  },
  {
    resource: "analytics",
    url: "/e/pardals/informes?desglos=comerc",
    what: "informes per comerç",
  },
  {
    resource: "analytics",
    url: "/e/personal/informes?tab=categories&mesos=3",
    what: "informes, categories",
  },
  {
    resource: "analytics",
    url: "/e/pardals/informes?tab=etiquetes",
    what: "informes per etiqueta",
  },
  { resource: "analytics", url: "/e/personal/previsio", what: "previsio de saldo" },
  {
    resource: "analytics",
    url: "/e/personal/previsio/previsibilitat",
    what: "previsibilitat de la despesa",
  },
  { resource: "savings", url: "/e/personal/estalvi", what: "estalvi" },
  { resource: "savings", url: "/e/personal/estalvi/objectiu", what: "objectiu d'estalvi" },
  { resource: "utilities", url: "/e/pardals/subministraments", what: "subministraments" },
  {
    resource: "utilities",
    url: "/e/personal/subministraments",
    what: "subministraments amb una sola categoria",
  },
  { resource: "utilities", url: "/e/pardals/subministraments/tria", what: "què se segueix" },
  { resource: "transactions", url: "/e/personal/moviments", what: "llista de moviments" },
  {
    resource: "transactions",
    url: "/e/personal/moviments?vista=revisar",
    what: "safata de revisio",
  },
  {
    resource: "transactions",
    url: "/e/personal/moviments?vista=transferencies",
    what: "transferencies",
  },
  { resource: "recurring", url: "/e/personal/previsio/recurrents", what: "recurrents" },
  {
    resource: "categories",
    url: "/e/personal/configuracio?seccio=categories",
    what: "pla de categories",
  },
  {
    resource: "tags",
    url: "/e/personal/configuracio?seccio=etiquetes",
    what: "etiquetes",
  },
  { resource: "alerts", url: "/e/personal/avisos", what: "avisos" },
  { resource: "workspaces", url: "/e/personal/configuracio", what: "configuracio de l'espai" },
  { resource: "connections", url: "/administracio/bancs", what: "connexions bancaries" },
  { resource: "jobs", url: "/administracio/tasques", what: "feines del planificador" },
  { resource: "users", url: "/administracio", what: "usuaris" },
  { resource: "subscriptions", url: "/e/personal/subscripcions", what: "subscripcions" },
  { resource: "bills", url: "/e/pardals/rebuts", what: "rebuts" },
];

/**
 * The resources that have no page, and why.
 *
 * They are the same two that `AGENTS.md` already declares as exceptions to
 * the four-file rule. If one day there is another, better that the coverage
 * test forces the reason to be written here than that it goes by in silence.
 */
const WITHOUT_PAGE: Record<string, string> = {
  exports: "nomes descarregues (CSV, XLSX, PDF), penjades de Moviments i d'Informes",
  search: "es un quadre sobre cada pagina: nomes respon la llista",
};

let session: Session;

beforeAll(async () => {
  await db.delete(alerts);
  await db.delete(balances);
  await db.delete(syncRuns);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(rules);
  await db.delete(merchants);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  // The sample data gives pages with real content: rows, charts and
  // pagination. An empty page checks next to nothing.
  await fillForTests("demo@exemple.cat", PASSWORD);
  session = await signIn("demo@exemple.cat");
}, 180_000);

describe("every page meets the contract", () => {
  for (const { url, what } of Pages) {
    test(`${what} (${url})`, async () => {
      const res = await requestAs(session, url);
      expect(res.status).toBe(200);

      const html = await res.text();
      const violations = await checkDocument(html);

      // The message comes out whole: a list of rules without what they say
      // forces whoever reads it to go and look for the code.
      expect(violations, `${url}\n${formatViolations(violations)}`).toEqual([]);
    });
  }
});

describe("the pages of a utility, which carry an id", () => {
  test("the utility, its bills and one bill meet the contract", async () => {
    const list = await (await requestAs(session, "/e/pardals/subministraments")).text();
    const utility = /\/e\/pardals\/subministraments\/\d+/.exec(list)?.[0] ?? "";
    const bills = await (await requestAs(session, `${utility}/consums`)).text();
    const bill = /\/e\/pardals\/subministraments\/\d+\/factures\/\d+/.exec(bills)?.[0] ?? "";

    for (const url of [utility, `${utility}/consums?mostra=sense`, bill]) {
      const res = await requestAs(session, url);
      expect(res.status, url).toBe(200);
      const violations = await checkDocument(await res.text());
      expect(violations, `${url}\n${formatViolations(violations)}`).toEqual([]);
    }
  });
});

describe("old urls redirect to the new ones", () => {
  const moves: [string, string][] = [
    ["/usuaris", "/administracio"],
    ["/connexions", "/administracio/bancs"],
    ["/feines", "/administracio/tasques"],
    ["/e/personal/recurrents", "/e/personal/previsio/recurrents"],
    ["/e/personal/moviments/revisio", "/e/personal/moviments?vista=revisar"],
    ["/e/personal/categories", "/e/personal/configuracio?seccio=categories"],
    ["/e/personal/etiquetes", "/e/personal/configuracio?seccio=etiquetes"],
  ];

  for (const [from, to] of moves) {
    test(`${from} → ${to}`, async () => {
      const res = await requestAs(session, from);
      expect(res.status).toBe(301);
      expect(res.headers.get("Location")).toBe(to);
    });
  }
});

describe("the sign-in page, which has no session yet", () => {
  test("meets the contract all the same", async () => {
    // No cookie: it is the only page drawn for someone who has not signed in,
    // and the only one that carries a `_csrf` per form.
    const res = await app.request("/entrada");
    expect(res.status).toBe(200);

    const html = await res.text();
    const violations = await checkDocument(html);
    expect(violations, `/entrada\n${formatViolations(violations)}`).toEqual([]);
  });
});

describe("the table's coverage", () => {
  test("every resource in src/routes/ has a page in the table or a reason not to", async () => {
    const entries = await readdir(join(import.meta.dir, "..", "src", "routes"), {
      withFileTypes: true,
    });
    const resources = entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .toSorted();

    const covered = new Set(Pages.map((p) => p.resource));
    const forgotten = resources.filter((r) => !covered.has(r) && !(r in WITHOUT_PAGE));

    expect(
      forgotten,
      `These resources are in neither Pages nor WITHOUT_PAGE: ${forgotten.join(", ")}.\n` +
        "Add their page, or say why they have none.",
    ).toEqual([]);
  });

  test("and the table names no resource that no longer exists", async () => {
    const entries = await readdir(join(import.meta.dir, "..", "src", "routes"), {
      withFileTypes: true,
    });
    const resources = new Set(entries.filter((e) => e.isDirectory()).map((e) => e.name));

    const ghosts = [...new Set(Pages.map((p) => p.resource)), ...Object.keys(WITHOUT_PAGE)]
      .filter((r) => !resources.has(r))
      .toSorted();

    expect(ghosts, `These resources are gone: ${ghosts.join(", ")}`).toEqual([]);
  });
});
