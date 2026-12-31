/**
 * Users and access.
 *
 * The test that matters most in this file is the last one: that the guard on
 * the administration screen **closes off only the administration screen**. An
 * `app.route("/", admin)` with a `use("*")` inside applies the guard to the
 * whole application and locks non-administrators out of the program; it
 * happened, and it cannot be seen if every test signs in as an administrator.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { checkDocument, formatViolations } from "htmx-contract";

import { app } from "../src/server.ts";
import { PASSWORD, signIn } from "./helpers.ts";
import { db } from "../src/db/client.ts";
import {
  categories,
  ledgers,
  userLedgerPermissions,
  users,
  userSessions,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { seedCategories } from "../src/services/seed.ts";
import { espaiUi } from "../src/lib/espai-color.ts";

let idPersonal = 0;

beforeEach(async () => {
  await db.delete(userSessions);
  await db.delete(userLedgerPermissions);
  await db.delete(categories);
  await db.delete(users);
  await db.delete(ledgers);

  const [personal] = await db
    .insert(ledgers)
    .values({
      code: "personal",
      name: "Personal",
      description: "",
      currency: "EUR",
      color: "#2563eb",
      colorUi: espaiUi("#2563eb"),
      overdraftThreshold: "0.00",
      position: 0,
      isActive: true,
      alertRecipients: [],
    })
    .returning();
  idPersonal = personal?.id ?? 0;
  await seedCategories(idPersonal);

  const passwordHash = await hashPassword(PASSWORD);
  const created = await db
    .insert(users)
    .values([
      {
        email: "arrel@exemple.cat",
        fullName: "Arrel",
        passwordHash,
        isAdmin: true,
        isActive: true,
      },
      {
        email: "pau@exemple.cat",
        fullName: "Pau",
        passwordHash,
        isAdmin: false,
        isActive: true,
      },
    ])
    .returning();

  // Pau is not an administrator, but does have access to a workspace.
  const pau = created.find((u) => u.email === "pau@exemple.cat");
  await db
    .insert(userLedgerPermissions)
    .values({ userId: pau?.id ?? 0, ledgerId: idPersonal, role: "editor" });
});

describe("the users screen", () => {
  test("an administrator gets in", async () => {
    const { cookie } = await signIn("arrel@exemple.cat");
    const res = await app.request("/administracio", { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
  });

  test("whoever is not gets a 404, not a 403", async () => {
    const { cookie } = await signIn("pau@exemple.cat");
    const res = await app.request("/usuaris", { headers: { Cookie: cookie } });
    expect(res.status).toBe(404);
  });
});

describe("the administration guard does not close off the rest of the program", () => {
  test("a non-administrator still gets into their workspace", async () => {
    const { cookie } = await signIn("pau@exemple.cat");

    for (const path of [
      "/e/personal",
      "/e/personal/moviments",
      "/e/personal/previsio/recurrents",
      "/e/personal/informes",
      "/e/personal/previsio",
    ]) {
      const res = await app.request(path, { headers: { Cookie: cookie } });
      expect({ path, state: res.status }).toEqual({ path, state: 200 });
    }
  });

  test("and also into their pages outside the workspaces", async () => {
    const { cookie } = await signIn("pau@exemple.cat");
    const res = await app.request("/contrasenya", { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
  });
});

describe("Avisos and Configuració follow the role in the espai", () => {
  const configPaths = [
    "/e/personal/configuracio",
    "/e/personal/configuracio?seccio=categories",
    "/e/personal/configuracio?seccio=etiquetes",
  ];
  const alertsPath = "/e/personal/avisos";

  async function give(email: string, role: "viewer" | "editor" | "admin") {
    const [who] = await db.select().from(users).where(eq(users.email, email));
    const userId = who?.id ?? 0;
    await db.delete(userLedgerPermissions).where(eq(userLedgerPermissions.userId, userId));
    await db.insert(userLedgerPermissions).values({ userId, ledgerId: idPersonal, role });
  }

  async function visit(email: string) {
    const { cookie } = await signIn(email);
    const get = (path: string) => app.request(path, { headers: { Cookie: cookie } });
    const html = await (await get("/e/personal")).text();
    return {
      alerts: (await get(alertsPath)).status,
      config: await Promise.all(configPaths.map(async (path) => (await get(path)).status)),
      bar: html.slice(0, html.indexOf('id="contingut"')),
      html,
    };
  }

  for (const role of ["viewer", "editor"] as const) {
    test(`a ${role} reads Avisos and cannot open Configuració`, async () => {
      await give("pau@exemple.cat", role);
      const { alerts, config, bar, html } = await visit("pau@exemple.cat");
      expect(alerts).toBe(200);
      // A 403 and not a 404: they already know the espai exists.
      expect(config).toEqual([403, 403, 403]);
      expect(bar).toContain(alertsPath);
      expect(html).not.toContain("/e/personal/configuracio");
      expect(html).not.toContain("/administracio");
    });
  }

  test("whoever can configure gets in without administering the installation", async () => {
    await give("pau@exemple.cat", "admin");
    const { alerts, config, bar, html } = await visit("pau@exemple.cat");
    expect(alerts).toBe(200);
    expect(config).toEqual([200, 200, 200]);
    expect(bar).toContain("/e/personal/configuracio");
    expect(html).not.toContain("/administracio");
  });

  test("administering the installation opens neither", async () => {
    const outside = await visit("arrel@exemple.cat");
    expect([outside.alerts, ...outside.config]).toEqual([404, 404, 404, 404]);

    await give("arrel@exemple.cat", "viewer");
    const inside = await visit("arrel@exemple.cat");
    expect([inside.alerts, ...inside.config]).toEqual([200, 403, 403, 403]);
    expect(inside.html).not.toContain("/e/personal/configuracio");
    expect(inside.html).toContain("/administracio");
  });

  test("an administrator with access gets in and sees the sections", async () => {
    const [root] = await db.select().from(users).where(eq(users.email, "arrel@exemple.cat"));
    await db.insert(userLedgerPermissions).values({
      userId: root?.id ?? 0,
      ledgerId: idPersonal,
      role: "admin",
    });

    const { cookie } = await signIn("arrel@exemple.cat");

    for (const path of [...configPaths, alertsPath]) {
      const res = await app.request(path, { headers: { Cookie: cookie } });
      expect({ path, state: res.status }).toEqual({ path, state: 200 });
    }

    const html = await (
      await app.request("/e/personal", { headers: { Cookie: cookie } })
    ).text();
    const idxConfig = html.indexOf(">Configuració<");
    const idxAdmin = html.indexOf('aria-label="Administració"');
    expect(idxConfig).toBeGreaterThan(-1);
    expect(idxAdmin).toBeGreaterThan(-1);
    expect(idxConfig).toBeLessThan(idxAdmin);

    expect(html).toContain("/e/personal/configuracio");
    expect(html).toContain("/e/personal/avisos");
    expect(html).not.toContain("/e/personal/comercos");
    expect(html).not.toContain("/e/personal/actors");
    expect(html).not.toContain("/e/personal/regles");
    expect(html).toContain("/administracio");
  });
});

describe("granting access to a workspace", () => {
  test("they do not have it until somebody gives it to them", async () => {
    const passwordHash = await hashPassword(PASSWORD);
    const [fresh] = await db
      .insert(users)
      .values({
        email: "sogra@exemple.cat",
        fullName: "Sogra",
        passwordHash,
        isAdmin: false,
        isActive: true,
      })
      .returning();

    const session = await signIn("sogra@exemple.cat");
    expect(
      (await app.request("/e/personal", { headers: { Cookie: session.cookie } })).status,
    ).toBe(404);

    // The administrator gives them one.
    const admin = await signIn("arrel@exemple.cat");
    const res = await app.request(`/usuaris/${fresh?.id}/acces`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
        "X-CSRF-Token": admin.csrf,
        "HX-Request": "true",
      },
      body: new URLSearchParams({ ledger_id: String(idPersonal), role: "viewer" }).toString(),
    });
    expect(res.status).toBe(200);

    // And now yes.
    expect(
      (await app.request("/e/personal", { headers: { Cookie: session.cookie } })).status,
    ).toBe(200);
  });

  test("removing it leaves them out again", async () => {
    const [pau] = await db.select().from(users).where(eq(users.email, "pau@exemple.cat"));
    const session = await signIn("pau@exemple.cat");
    const admin = await signIn("arrel@exemple.cat");

    await app.request(`/usuaris/${pau?.id}/acces`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
        "X-CSRF-Token": admin.csrf,
        "HX-Request": "true",
      },
      body: new URLSearchParams({ ledger_id: String(idPersonal), role: "" }).toString(),
    });

    expect(
      (await app.request("/e/personal", { headers: { Cookie: session.cookie } })).status,
    ).toBe(404);
  });
});

describe("the access matrix", () => {
  async function post(url: string, body: Record<string, string>) {
    const admin = await signIn("arrel@exemple.cat");
    return app.request(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
        "X-CSRF-Token": admin.csrf,
        "HX-Request": "true",
      },
      body: new URLSearchParams(body).toString(),
    });
  }
  const userByEmail = async (email: string) =>
    (await db.select().from(users).where(eq(users.email, email)))[0];

  test("the page says both rules, and has no developer command", async () => {
    const { cookie } = await signIn("arrel@exemple.cat");
    const html = await (
      await app.request("/administracio", { headers: { Cookie: cookie } })
    ).text();
    expect(html).toContain("Afecta tota la instal·lació");
    expect(html).toContain("no dona accés a cap espai");
    expect(html).toContain("Accés de Pau a Personal");
    expect(html).not.toContain("bun run");
    const violations = await checkDocument(html);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  test("a cell never makes anybody an administrator, whatever is sent with it", async () => {
    const pau = await userByEmail("pau@exemple.cat");
    const res = await post(`/usuaris/${pau?.id}/acces`, {
      ledger_id: String(idPersonal),
      role: "admin",
      is_admin: "on",
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`<tr id="usuari-${pau?.id}"`);
    expect((await userByEmail("pau@exemple.cat"))?.isAdmin).toBe(false);
    expect(await db.select().from(userLedgerPermissions)).toMatchObject([
      { userId: pau?.id, ledgerId: idPersonal, role: "admin" },
    ]);
  });

  test("an administrator with no access still gets the same 404 as for nothing", async () => {
    const { cookie } = await signIn("arrel@exemple.cat");
    const get = async (path: string) => {
      const res = await app.request(path, { headers: { Cookie: cookie } });
      return { status: res.status, body: await res.text() };
    };
    const closed = await get("/e/personal");
    expect(closed.status).toBe(404);
    expect(closed).toEqual(await get("/e/no-existeix"));
  });

  test("an invited person starts with no espai", async () => {
    const res = await post("/usuaris", {
      email: "nova@exemple.cat",
      full_name: "Nova",
      password: "una-contrasenya-llarga",
    });
    expect(res.status).toBe(200);
    const created = await userByEmail("nova@exemple.cat");
    expect(created?.isAdmin).toBe(false);
    expect(
      await db
        .select()
        .from(userLedgerPermissions)
        .where(eq(userLedgerPermissions.userId, created?.id ?? 0)),
    ).toEqual([]);
  });

  test("a wrong password form comes back as a row of the table", async () => {
    const pau = await userByEmail("pau@exemple.cat");
    const res = await post(`/usuaris/${pau?.id}/contrasenya`, { password: "curta" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain(`<tr id="usuari-${pau?.id}"`);
  });
});

describe("deactivating a user", () => {
  test("closes their open sessions", async () => {
    const [pau] = await db.select().from(users).where(eq(users.email, "pau@exemple.cat"));
    const session = await signIn("pau@exemple.cat");
    expect(
      (await app.request("/contrasenya", { headers: { Cookie: session.cookie } })).status,
    ).toBe(200);

    const admin = await signIn("arrel@exemple.cat");
    await app.request(`/usuaris/${pau?.id}/estat`, {
      method: "POST",
      headers: { Cookie: admin.cookie, "X-CSRF-Token": admin.csrf, "HX-Request": "true" },
    });

    // The session is no longer valid: back to the sign-in page.
    const res = await app.request("/contrasenya", { headers: { Cookie: session.cookie } });
    expect(res.status).toBe(303);
  });

  test("an administrator cannot deactivate themselves", async () => {
    const [root] = await db.select().from(users).where(eq(users.email, "arrel@exemple.cat"));
    const admin = await signIn("arrel@exemple.cat");

    const res = await app.request(`/usuaris/${root?.id}/estat`, {
      method: "POST",
      headers: { Cookie: admin.cookie, "X-CSRF-Token": admin.csrf, "HX-Request": "true" },
    });
    expect(res.status).toBe(422);

    const [still] = await db
      .select()
      .from(users)
      .where(eq(users.id, root?.id ?? 0));
    expect(still?.isActive).toBe(true);
  });
});

describe("editing a user", () => {
  test("changes the name and the installation role", async () => {
    const [pau] = await db.select().from(users).where(eq(users.email, "pau@exemple.cat"));
    const admin = await signIn("arrel@exemple.cat");

    const res = await app.request(`/usuaris/${pau?.id}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
        "X-CSRF-Token": admin.csrf,
        "HX-Request": "true",
      },
      body: new URLSearchParams({ full_name: "Pau Actualitzat", is_admin: "on" }).toString(),
    });
    expect(res.status).toBe(200);

    const [updatedOne] = await db
      .select()
      .from(users)
      .where(eq(users.id, pau?.id ?? 0));
    expect(updatedOne?.fullName).toBe("Pau Actualitzat");
    expect(updatedOne?.isAdmin).toBe(true);
  });

  test("an administrator cannot take admin away from themselves", async () => {
    const [root] = await db.select().from(users).where(eq(users.email, "arrel@exemple.cat"));
    const admin = await signIn("arrel@exemple.cat");

    const res = await app.request(`/usuaris/${root?.id}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
        "X-CSRF-Token": admin.csrf,
        "HX-Request": "true",
      },
      body: new URLSearchParams({ full_name: "Arrel" }).toString(),
    });
    expect(res.status).toBe(422);

    const [still] = await db
      .select()
      .from(users)
      .where(eq(users.id, root?.id ?? 0));
    expect(still?.isAdmin).toBe(true);
  });
});

describe("resetting the password", () => {
  test("closes their sessions and lets them in with the new one", async () => {
    const [pau] = await db.select().from(users).where(eq(users.email, "pau@exemple.cat"));
    const session = await signIn("pau@exemple.cat");
    const admin = await signIn("arrel@exemple.cat");

    const newPassword = "contrasenya-nova-llarga";
    const res = await app.request(`/usuaris/${pau?.id}/contrasenya`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
        "X-CSRF-Token": admin.csrf,
        "HX-Request": "true",
      },
      body: new URLSearchParams({ password: newPassword }).toString(),
    });
    expect(res.status).toBe(200);

    // The old session is no longer valid.
    expect(
      (await app.request("/contrasenya", { headers: { Cookie: session.cookie } })).status,
    ).toBe(303);

    // And they can sign in with the new one.
    const get = await app.request("/entrada");
    const loginHtml = await get.text();
    const seed = (get.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const field = /name="_csrf" value="([^"]+)"/.exec(loginHtml)?.[1] ?? "";
    const login = await app.request("/entrada", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: seed },
      body: new URLSearchParams({
        _csrf: field,
        email: "pau@exemple.cat",
        password: newPassword,
      }).toString(),
    });
    expect(login.status).toBe(303);
  });

  test("one that is too short returns errors in the form", async () => {
    const [pau] = await db.select().from(users).where(eq(users.email, "pau@exemple.cat"));
    const admin = await signIn("arrel@exemple.cat");

    const res = await app.request(`/usuaris/${pau?.id}/contrasenya`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: admin.cookie,
        "X-CSRF-Token": admin.csrf,
        "HX-Request": "true",
      },
      body: new URLSearchParams({ password: "curta" }).toString(),
    });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain("is-invalid");
    expect(body).toContain("10 car");
  });
});
