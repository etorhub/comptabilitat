/**
 * The overall layout.
 *
 * Three things the whole application depends on live here:
 *
 *   1. The CSRF token, published **once** as the `<body>`'s `hx-headers`.
 *      Every htmx request inherits it. No form carries one of its own.
 *   2. The `#toast`, the only place errors appear.
 *   3. The `htmx:beforeSwap` that lets 4xx responses through. Without it htmx
 *      discards error responses and the `#toast` would never arrive.
 *
 * The sidebar is the design system's. Pages that have not been migrated yet
 * sit in `.legacy`, so `components.css` can be linked without wiping their
 * headings and links.
 */

import { html, raw } from "hono/html";
import type { Html } from "../lib/html.ts";

import type { Ledger, LedgerRole, User } from "../db/schema/index.ts";
import { CSRF_HEADER } from "../lib/csrf.ts";
import { staticHref } from "../lib/static-files.ts";
import { parseTheme, themeAttribute, themeHead, type ThemeChoice } from "../lib/appearance.ts";
import { espaiStyle } from "../lib/espai-color.ts";
import { oobAttributes } from "../lib/oob.ts";
import { copy } from "../copy.ts";
import { Button, Icon, initialOf, type IconName } from "./ui.ts";

export interface LayoutProps {
  title: string;
  user: User;
  csrfToken: string;
  /** The workspaces the user can reach, for the picker. */
  workspaces: (Ledger & { role: LedgerRole })[];
  /** The active workspace, when the page is inside one. */
  workspace?: Ledger | undefined;
  /**
   * The URL being viewed (`c.req.path`), so it can be marked in the menu.
   */
  path?: string;
  /** Administració: no espai, a neutral accent. Usuaris, connexions, tasques. */
  admin?: boolean;
  /**
   * Unmigrated page bodies. `components.css` zeroes heading margins and
   * restyles every link; `.legacy` puts the old ones back.
   */
  legacy?: boolean;
  /**
   * Pages still drawn with the old palette stay light, whatever was chosen.
   * Defaults to `legacy`.
   */
  forceLight?: boolean;
  /** The sidebar counters. They are out-of-band targets. */
  toReview?: number;
  newAlerts?: number;
  children: unknown;
}

/**
 * The little JavaScript there is, and why.
 *
 * - `beforeSwap`: by default htmx swaps nothing when the response is 4xx.
 *   Since errors arrive as an out-of-band `#toast` inside a 4xx, they have to
 *   be let through. No extensions.
 * - `afterSwap`: redraws any charts that came in with a fragment. It does
 *   nothing unless the page has charts.
 * - ⌘J / Ctrl+J toggles the xat panel. The panel itself is a checkbox, the
 *   same idiom as the old drawer: no client state.
 */
const SCRIPT_BASE = raw(`
document.body.addEventListener("htmx:beforeSwap", function (e) {
  var codi = e.detail.xhr.status;
  if (codi >= 400 && codi < 500) {
    e.detail.shouldSwap = true;
    e.detail.isError = false;
  }
});
document.body.addEventListener("htmx:afterSwap", function () {
  if (window.Grafics) window.Grafics.dibuixaTots();
});
document.body.addEventListener("htmx:afterSettle", function () {
  if (window.Grafics) window.Grafics.dibuixaTots();
});
document.querySelectorAll("[data-aparença-ara]").forEach(function (el) {
  if (!window.matchMedia) return;
  var fosc = window.matchMedia("(prefers-color-scheme: dark)").matches;
  el.textContent = fosc ? "El dispositiu està en fosc" : "El dispositiu està en clar";
});
document.addEventListener("keydown", function (e) {
  if ((e.metaKey || e.ctrlKey) && (e.key === "j" || e.key === "J")) {
    var box = document.getElementById("xat-obert");
    if (!box) return;
    e.preventDefault();
    box.checked = !box.checked;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  }
});
`);

function themeButton(theme: ThemeChoice, value: ThemeChoice, label: string): Html {
  const on = theme === value;
  return html`<button
    type="button"
    class="${on ? "is-active" : ""}"
    aria-pressed="${on ? "true" : "false"}"
    hx-post="/aparença"
    hx-vals='{"tema":"${value}"}'
    hx-swap="none"
  >
    ${label}
  </button>`;
}

/** Sistema / Clar / Fosc. Each button saves and reloads the page. */
function ThemeSwitch(theme: ThemeChoice, id: string): Html {
  return html`<div class="aparença">
    <span class="t-caption" id="${id}">Aparença</span>
    <div class="seg" role="group" aria-labelledby="${id}">
      ${themeButton(theme, "system", "Sistema")} ${themeButton(theme, "light", "Clar")}
      ${themeButton(theme, "dark", "Fosc")}
    </div>
    ${
      theme === "system"
        ? html`<span class="t-caption" data-aparença-ara>Segueix el mode del dispositiu</span>`
        : html`<span class="t-caption">S'aplica a tots els espais i dispositius.</span>`
    }
  </div>`;
}

const MARK = raw(
  `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M3 8h7M3 11.5h4" stroke-width="2" stroke-linecap="round" fill="none" style="stroke: var(--surface)"/></svg>`,
);

export function Layout(props: LayoutProps): Html {
  const {
    title,
    user,
    csrfToken,
    workspaces,
    workspace,
    toReview = 0,
    newAlerts = 0,
    path = "",
    admin = false,
    legacy = true,
    forceLight = legacy,
  } = props;

  const espai = workspace ? espaiStyle(workspace.color, workspace.colorUi) : "";
  const theme = parseTheme(user.theme);

  return html`<!doctype html>
    <html lang="ca" ${raw(themeAttribute(theme, forceLight))}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        ${raw(themeHead(theme, forceLight))}
        <title>${title} · Comptabilitat</title>
        <link rel="icon" href="${staticHref("favicon.svg")}" />
        <link rel="stylesheet" href="${staticHref("tokens.css")}" />
        <link rel="stylesheet" href="${staticHref("components.css")}" />
        <link rel="stylesheet" href="${staticHref("app.css")}" />
        <script src="${staticHref("htmx.min.js")}" defer></script>
        <script src="${staticHref("echarts.min.js")}" defer></script>
        <script src="${staticHref("grafics.js")}" defer></script>
      </head>
      <body
        class="${admin ? "app is-admin" : "app"}"
        style="${espai}"
        hx-headers='{"${raw(CSRF_HEADER)}": "${csrfToken}"}'
      >
        <a class="salta" href="#contingut">Ves al contingut</a>
        <div class="shell">
          <div class="shell-side">
            ${Sidebar({ user, workspaces, workspace, toReview, newAlerts, path, admin, theme })}
          </div>
          <main id="contingut" class="main">
            <div class="container">
              ${legacy ? html`<div class="legacy">${props.children}</div>` : props.children}
            </div>
          </main>
        </div>
        ${workspace ? TabBar(workspace.code, path) : ""}
        ${workspace ? MorePanel(workspace.code, user.isAdmin, theme) : ""}
        ${workspace ? ChatPanel(workspace.code) : ""}
        <div id="toast" aria-live="polite"></div>
        <script>
          ${SCRIPT_BASE}
        </script>
      </body>
    </html>` as Html;
}

interface SidebarProps {
  user: User;
  workspaces: (Ledger & { role: LedgerRole })[];
  workspace?: Ledger | undefined;
  toReview: number;
  newAlerts: number;
  path: string;
  admin: boolean;
  theme: ThemeChoice;
}

/**
 * Which menu link is the current page.
 *
 * The **longest** match wins, not the first: `/e/x` is the start of all the
 * others, and `/administracio` is the start of `/administracio/bancs`.
 */
function activeLink(routes: string[], path: string): string | undefined {
  const paths = routes.filter((href) => path === href || path.startsWith(`${href}/`));
  return paths.toSorted((a, b) => b.length - a.length)[0];
}

interface NavItem {
  href: string;
  text: string;
  icon: IconName;
  counter?: Html;
}

function NavLink(item: NavItem, current: boolean): Html {
  return html`<a
    class="nav-item${current ? " is-active" : ""}"
    href="${item.href}"
    ${current ? raw('aria-current="page"') : ""}
  >
    ${Icon(item.icon)}
    <span>${item.text}</span>
    ${item.counter ?? ""}
  </a>` as Html;
}

function Sidebar({
  user,
  workspaces,
  workspace,
  toReview,
  newAlerts,
  path,
  admin,
  theme,
}: SidebarProps) {
  const code = workspace?.code;
  const back = workspaces[0];

  const links: NavItem[] = code
    ? [
        { href: `/e/${code}`, text: copy.inici, icon: "home" },
        {
          href: `/e/${code}/moviments`,
          text: copy.moviments,
          icon: "list",
          counter: ReviewCounter(toReview),
        },
        { href: `/e/${code}/previsio`, text: copy.previsio, icon: "trend" },
        { href: `/e/${code}/informes`, text: "Informes", icon: "bars" },
        ...(user.isAdmin
          ? [
              {
                href: `/e/${code}/avisos`,
                text: copy.avisos,
                icon: "bell" as const,
                counter: AlertCounter(newAlerts),
              },
            ]
          : []),
      ]
    : [];

  const espaiLinks: NavItem[] = code
    ? [
        { href: `/e/${code}/xat`, text: "Xat", icon: "chat" },
        ...(user.isAdmin
          ? [
              {
                href: `/e/${code}/configuracio`,
                text: copy.configuracio,
                icon: "sliders" as const,
              },
            ]
          : []),
      ]
    : [];

  const adminLinks: NavItem[] = [
    { href: "/administracio", text: copy.acces, icon: "users" },
    { href: "/administracio/bancs", text: "Bancs", icon: "bank" },
    { href: "/administracio/tasques", text: "Tasques", icon: "clock" },
  ];

  const shown = admin ? adminLinks : [...links, ...espaiLinks];
  const active = activeLink(
    [...shown.map((e) => e.href), ...(user.isAdmin && !admin ? ["/administracio"] : [])],
    path,
  );

  const initial = initialOf(user.fullName || user.email);
  const name = user.fullName || user.email;

  return html`<nav class="side" aria-label="Navegació principal">
    <div class="brand">
      <span class="brand-mark">${MARK}</span>
      Comptabilitat
    </div>

    ${
      admin
        ? html`<div class="nav">
            ${
              back
                ? html`<a class="nav-item" href="/e/${back.code}">
                    ${Icon("chev-left")}
                    <span>Torna a ${back.name}</span>
                  </a>`
                : ""
            }
            <div class="nav-label">Administració</div>
            <p class="t-caption">Afecta tota la instal·lació, no un espai.</p>
            ${adminLinks.map((item) => NavLink(item, item.href === active))}
          </div>`
        : html`${
            workspaces.length > 0
              ? html`<label class="espai-switch">
                  <span class="dot dot-lg" style="background:var(--espai)"></span>
                  <select
                    aria-label="Canvia d'espai"
                    onchange="window.location.href = '/e/' + this.value"
                  >
                    ${code ? "" : html`<option value="" selected>Tria un espai</option>`}
                    ${workspaces.map(
                      (e) =>
                        html`<option value="${e.code}" ${e.code === code ? raw("selected") : ""}>
                          ${e.name}
                        </option>`,
                    )}
                  </select>
                  ${Icon("chev-down", "sm")}
                </label>`
              : ""
          }
          <div class="nav">
            ${links.map((item) => NavLink(item, item.href === active))}
          </div>
          ${
            espaiLinks.length > 0
              ? html`<div class="nav">
                  <div class="nav-label">Espai</div>
                  ${espaiLinks.map((item) => NavLink(item, item.href === active))}
                </div>`
              : ""
          }
          ${
            user.isAdmin
              ? html`<div class="nav">
                  <a class="nav-item" href="/administracio">
                    ${Icon("shield")}
                    <span>${copy.administracio}</span>
                  </a>
                </div>`
              : ""
          }`
    }

    <div class="side-foot">
      <div class="side-who">
        <span class="av av-sm av-round">${initial}</span>
        <span class="side-id">
          <span class="side-name">${name}</span>
          <span class="t-caption">${user.isAdmin ? "Administrador" : "Membre"}</span>
        </span>
      </div>
      ${ThemeSwitch(theme, "aparença-menu")}
      <form hx-post="/sortida" hx-swap="none" hx-disabled-elt="find button">
        ${Button({ variant: "ghost", size: "sm", block: true, label: "Tanca la sessió" })}
      </form>
    </div>
  </nav>` as Html;
}

function tabLink(href: string, icon: IconName, label: string, active: boolean): Html {
  return html`<a
    href="${href}"
    class="${active ? "is-active" : ""}"
    ${active ? raw('aria-current="page"') : ""}
  >
    ${Icon(icon)}
    <span>${label}</span>
  </a>` as Html;
}

/**
 * Phone navigation. The sidebar stays for wide screens; under 800px the
 * stylesheet hides it and shows this bar. "Més" opens a panel of the links
 * that do not fit. No second copy of the review counter: that id lives once,
 * on the sidebar.
 */
function TabBar(code: string, path: string): Html {
  const base = `/e/${code}`;
  const revisa = path.includes("vista=revisar");
  const moviments = path.startsWith(`${base}/moviments`) && !revisa;
  const inici = path === base || path === `${base}/`;
  const previsio = path.startsWith(`${base}/previsio`);

  return html`<nav class="tabbar tabbar-live" aria-label="Navegació">
    ${tabLink(base, "home", copy.inici, inici)}
    ${tabLink(`${base}/moviments`, "list", copy.moviments, moviments)}
    ${tabLink(`${base}/moviments?vista=revisar`, "inbox", copy.revisa, revisa)}
    ${tabLink(`${base}/previsio`, "trend", copy.previsio, previsio)}
    <label for="mes-obert">
      ${Icon("grid")}
      <span>Més</span>
    </label>
  </nav>` as Html;
}

function MorePanel(code: string, isAdmin: boolean, theme: ThemeChoice): Html {
  return html`<input type="checkbox" id="mes-obert" class="visualment-ocult" />
    <nav class="mes-panel" aria-label="Més">
      <a href="/e/${code}/informes">Informes</a>
      ${isAdmin ? html`<a href="/e/${code}/avisos">Avisos</a>` : ""}
      <label for="xat-obert">Xat</label>
      ${isAdmin ? html`<a href="/e/${code}/configuracio">Configuració</a>` : ""}
      ${isAdmin ? html`<a href="/administracio">Administració</a>` : ""}
      ${ThemeSwitch(theme, "aparença-mes")}
    </nav>` as Html;
}

/**
 * The xat dock. The checkbox is the open state; ⌘J flips it from the script
 * above. The conversation fragment loads the first time it opens.
 */
function ChatPanel(code: string): Html {
  return html`<input
      type="checkbox"
      id="xat-obert"
      class="visualment-ocult"
      hx-get="/e/${code}/xat/fragment/panell"
      hx-trigger="change[this.checked] once"
      hx-target="#panell-xat"
      hx-swap="innerHTML"
    />
    <aside id="panell-xat" class="xat-panel" aria-label="Xat"></aside>` as Html;
}

/**
 * The sidebar's two counters are **out-of-band targets**.
 *
 * They replace the previous application's `invalidaEspai()`, which re-fetched
 * almost everything after every mutation. Now whoever changes the number
 * returns it, and that is all. See `AGENTS.md`.
 *
 * Each id is drawn once. A second copy, on a phone tab for instance, would
 * leave the other one stuck with the old number.
 */
export function ReviewCounter(n: number, oob = false) {
  return html`<span
    ${oobAttributes("comptador-revisio", oob)}
    class="count${n > 0 ? " is-primary" : ""}"
    >${n > 0 ? String(n) : ""}</span
  >`;
}

export function AlertCounter(n: number, oob = false) {
  return html`<span
    ${oobAttributes("comptador-avisos", oob)}
    class="count${n > 0 ? " is-warn" : ""}"
    >${n > 0 ? String(n) : ""}</span
  >`;
}
