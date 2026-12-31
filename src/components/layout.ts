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
 * headings and links, and they stay light inside a shell that follows the theme.
 */

import { html, raw } from "hono/html";
import type { Html } from "../lib/html.ts";

import { roleAtLeast, type Ledger, type LedgerRole, type User } from "../db/schema/index.ts";
import { CSRF_HEADER } from "../lib/csrf.ts";
import { staticHref } from "../lib/static-files.ts";
import { parseTheme, themeAttribute, themeHead, type ThemeChoice } from "../lib/appearance.ts";
import { espaiStyle } from "../lib/espai-color.ts";
import { oobAttributes } from "../lib/oob.ts";
import { copy } from "../copy.ts";
import type { SwitcherFacts } from "../lib/switcher.ts";
import { SearchDialog, searchKeys } from "./search-dialog.ts";
import { Amount, Button, Icon, initialOf, safeColor, type IconName } from "./ui.ts";

export interface LayoutProps {
  title: string;
  user: User;
  csrfToken: string;
  /** The workspaces the user can reach, for the picker. */
  workspaces: SidebarEspai[];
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
   * restyles every link; `.legacy` puts the old ones back. They stay light,
   * whatever was chosen. The shell around them does not.
   */
  legacy?: boolean;
  /** The sidebar counters. They are out-of-band targets. */
  toReview?: number;
  newAlerts?: number;
  /** The browser says it is an Apple one: the shortcuts are ⌘ instead of Ctrl. */
  apple?: boolean;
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

export const MARK = raw(
  `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M3 8h7M3 11.5h4" stroke-width="2" stroke-linecap="round" fill="none" style="stroke: var(--surface)"/></svg>`,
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
    apple = false,
  } = props;

  const theme = parseTheme(user.theme);
  // Administration is inside no espai, but its tabs still have to go somewhere.
  const phoneEspai = workspace ?? workspaces[0];

  return html`<!doctype html>
    <html lang="ca" ${raw(themeAttribute(theme))}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        ${raw(themeHead(theme))}
        <title>${title} · Comptabilitat</title>
        <link rel="icon" href="${staticHref("favicon.svg")}" />
        <link rel="stylesheet" href="${staticHref("tokens.css")}" />
        <link rel="stylesheet" href="${staticHref("components.css")}" />
        <link rel="stylesheet" href="${staticHref("app.css")}" />
        ${workspace ? EspaiColor(workspace) : ""}
        <script src="${staticHref("htmx.min.js")}" defer></script>
        <script src="${staticHref("echarts.min.js")}" defer></script>
        <script src="${staticHref("grafics.js")}" defer></script>
        <script src="${staticHref("revisio.js")}" defer></script>
        <script src="${staticHref("consums.js")}" defer></script>
        ${workspace ? html`<script src="${staticHref("cerca.js")}" defer></script>` : ""}
      </head>
      <body
        class="${admin ? "app is-admin" : "app"}"
        hx-headers='{"${raw(CSRF_HEADER)}": "${csrfToken}"}'
      >
        <a class="salta" href="#contingut">Ves al contingut</a>
        <div class="shell">
          <div class="shell-side">
            ${Sidebar({ user, workspaces, workspace, toReview, newAlerts, path, admin, theme, apple })}
          </div>
          <main
            id="contingut"
            class="${legacy ? "main is-light" : "main"}"
            ${legacy ? raw('data-theme="light"') : ""}
          >
            <div class="container">
              ${legacy ? html`<div class="legacy">${props.children}</div>` : props.children}
            </div>
          </main>
        </div>
        ${phoneEspai ? PhoneNav({ user, workspaces, workspace: phoneEspai, path, admin, theme, counted: workspace !== undefined }) : ""}
        ${workspace ? SearchDialog({ code: workspace.code, apple, hasOthers: workspaces.length > 1 }) : ""}
        <div id="toast" aria-live="polite"></div>
        <script>
          ${SCRIPT_BASE}
        </script>
      </body>
    </html>` as Html;
}

/**
 * The espai colour, for the whole page. A `<style>` and not the `<body>`'s
 * `style` attribute, because a swap can replace the first and not the second.
 */
export function EspaiColor(workspace: Ledger, oob = false): Html {
  return html`<style ${oobAttributes("color-espai", oob)}>
    body{${raw(espaiStyle(workspace.color, workspace.colorUi))}}
  </style>` as Html;
}

export type SidebarEspai = Ledger & {
  role: LedgerRole;
  switcher?: SwitcherFacts;
  /** Movements to review in it. */
  toReview?: number;
};

interface SidebarProps {
  user: User;
  workspaces: SidebarEspai[];
  workspace?: Ledger | undefined;
  toReview: number;
  newAlerts: number;
  path: string;
  admin: boolean;
  theme: ThemeChoice;
  apple: boolean;
}

/**
 * Which menu link is the current page.
 *
 * The **longest** match wins, not the first: `/e/x` is the start of all the
 * others, and `/administracio` is the start of `/administracio/bancs`.
 */
function activeLink(routes: string[], url: string): string | undefined {
  const path = url.split("?")[0] ?? "";
  const paths = routes.filter((href) => path === href || path.startsWith(`${href}/`));
  return paths.toSorted((a, b) => b.length - a.length)[0];
}

/** Configuració asks for the role in that espai, so its link does too. */
function canConfigure(workspaces: SidebarEspai[], code: string): boolean {
  const role = workspaces.find((espai) => espai.code === code)?.role;
  return role !== undefined && roleAtLeast(role, "admin");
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

const savingsHref = (workspace: Ledger) => `/e/${workspace.code}/estalvi`;

/** Estalvi in the sidebar. Empty where the espai has it off. */
export function SavingsNav(workspace: Ledger, current = false, oob = false): Html {
  return html`<div class="nav-opcional" ${oobAttributes("nav-estalvi", oob)}>
    ${
      workspace.savingsEnabled
        ? NavLink({ href: savingsHref(workspace), text: copy.estalvi, icon: "wallet" }, current)
        : ""
    }
  </div>` as Html;
}

/** The same link in Més. */
export function SavingsMore(workspace: Ledger, oob = false): Html {
  return html`<div class="nav-opcional" ${oobAttributes("mes-estalvi", oob)}>
    ${workspace.savingsEnabled ? MoreLink(savingsHref(workspace), "wallet", copy.estalvi) : ""}
  </div>` as Html;
}

function Sidebar({
  user,
  workspaces,
  workspace,
  apple,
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
        { href: `/e/${code}/subministraments`, text: copy.subministraments, icon: "bolt" },
        {
          href: `/e/${code}/avisos`,
          text: copy.avisos,
          icon: "bell",
          counter: AlertCounter(newAlerts),
        },
      ]
    : [];

  const espaiLinks: NavItem[] =
    code && canConfigure(workspaces, code)
      ? [
          {
            href: `/e/${code}/configuracio`,
            text: copy.configuracio,
            icon: "sliders" as const,
          },
        ]
      : [];

  const adminLinks: NavItem[] = [
    { href: "/administracio", text: copy.acces, icon: "users" },
    { href: "/administracio/bancs", text: "Bancs", icon: "bank" },
    { href: "/administracio/tasques", text: "Tasques", icon: "clock" },
  ];

  const shown = admin ? adminLinks : [...links, ...espaiLinks];
  const active = activeLink(
    [
      ...shown.map((e) => e.href),
      ...(workspace && !admin ? [savingsHref(workspace)] : []),
      ...(user.isAdmin && !admin ? ["/administracio"] : []),
    ],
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
            <p class="t-caption nav-nota">Afecta tota la instal·lació, no un espai.</p>
            ${adminLinks.map((item) => NavLink(item, item.href === active))}
          </div>`
        : html`${code ? EspaiTools(workspaces, workspace, apple) : ""}
          <div class="nav">
            ${links.map(
              (item) => html`${NavLink(item, item.href === active)}
              ${
                workspace && item.href === `/e/${code}/previsio`
                  ? SavingsNav(workspace, active === savingsHref(workspace))
                  : ""
              }`,
            )}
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
        ${Button({ type: "submit", variant: "ghost", size: "sm", block: true, label: "Tanca la sessió" })}
      </form>
    </div>
  </nav>` as Html;
}

function tabLink(
  href: string,
  icon: IconName,
  label: string,
  active: boolean,
  describedBy?: string,
): Html {
  return html`<a
    href="${href}"
    class="${active ? "is-active" : ""}"
    ${active ? raw('aria-current="page"') : ""}
    ${describedBy ? raw(`aria-describedby="${describedBy}"`) : ""}
  >
    ${Icon(icon)}
    <span>${label}</span>
  </a>` as Html;
}

interface PhoneNavProps {
  user: User;
  workspaces: SidebarEspai[];
  workspace: Ledger;
  path: string;
  admin: boolean;
  theme: ThemeChoice;
  /** Whether this page drew the pending count. */
  counted: boolean;
}

/**
 * Phone navigation: four jobs with a tab each, and the rest under Més.
 *
 * Under 800px the stylesheet hides the sidebar and shows this. Més opens over
 * the page with a checkbox, so it needs no script and no route.
 *
 * The pending count is not drawn here. Its node is the sidebar's, the only
 * one there is, and the stylesheet sets it on Revisa: a second copy would keep
 * the old number after a swap.
 */
function PhoneNav(props: PhoneNavProps): Html {
  return html`<input type="checkbox" id="mes-obert" class="visualment-ocult" aria-label="Més" />
    ${MorePanel(props)} ${TabBar(props)}` as Html;
}

/**
 * The espai in the head of a phone page. It opens Més, where the espais are:
 * a second list of them here would be a second switcher.
 */
export function PhoneEspai({ name, color }: { name: string; color: string }): Html {
  return html`<label for="mes-obert" class="m-espai nomes-mobil">
    ${Dot(color)}${name}${Icon("chev-down", "sm")}
  </label>` as Html;
}

function TabBar({ workspace, path, admin, counted }: PhoneNavProps): Html {
  const base = `/e/${workspace.code}`;
  const at = path.split("?")[0] ?? "";
  const revisa = !admin && path.includes("vista=revisar");
  const moviments = at.startsWith(`${base}/moviments`) && !revisa;
  const inici = at === base || at === `${base}/`;
  const previsio = at.startsWith(`${base}/previsio`);
  const more = !(revisa || moviments || inici || previsio);

  return html`<nav class="tabbar tabbar-live" aria-label="Navegació">
    ${tabLink(base, "home", copy.inici, inici)}
    ${tabLink(`${base}/moviments`, "list", copy.moviments, moviments)}
    ${tabLink(`${base}/moviments?vista=revisar`, "inbox", copy.revisa, revisa, counted ? "comptador-revisio" : undefined)}
    ${tabLink(`${base}/previsio`, "trend", copy.previsio, previsio)}
    <label for="mes-obert" class="${more ? "is-active" : ""}">
      ${Icon("grid")}
      <span>Més</span>
    </label>
  </nav>` as Html;
}

function MoreLink(href: string, icon: IconName, label: string, sub?: string): Html {
  return html`<a class="mes-fila" href="${href}">
    ${Icon(icon)}
    <span class="mes-text">
      ${label}${sub ? html`<span class="t-caption">${sub}</span>` : ""}
    </span>
    ${Icon("chev-right", "sm")}
  </a>` as Html;
}

function MoreSearch(base: string): Html {
  return html`<a class="mes-fila" href="${base}/moviments?cerca=" data-cerca>
    ${Icon("search")}<span class="mes-text">Cerca</span>${Icon("chev-right", "sm")}
  </a>` as Html;
}

/** What has no tab. It shows the links the sidebar would, and no others. */
function MorePanel({ user, workspaces, workspace, admin, theme }: PhoneNavProps): Html {
  const base = `/e/${workspace.code}`;
  const name = user.fullName || user.email;

  return html`<nav class="mes-panel" aria-label="Més">
    <h2 class="t-h1">Més</h2>
    ${
      admin
        ? html`<div class="card">
            ${MoreLink("/administracio", "users", copy.acces)}
            ${MoreLink("/administracio/bancs", "bank", copy.bancs)}
            ${MoreLink("/administracio/tasques", "clock", copy.tasques)}
          </div>`
        : ""
    }
    <section aria-label="Espais">
      <h3 class="t-overline">Espai</h3>
      <div class="card">
        ${workspaces.map((espai) => MoreEspai(espai, !admin && espai.code === workspace.code))}
      </div>
    </section>
    ${
      admin
        ? ""
        : html`<div class="card">
            ${MoreSearch(base)}
            ${SavingsMore(workspace)}
            ${MoreLink(`${base}/informes`, "bars", copy.informes)}
            ${MoreLink(`${base}/subministraments`, "bolt", copy.subministraments)}
            ${MoreLink(`${base}/avisos`, "bell", copy.avisos)}
            ${
              canConfigure(workspaces, workspace.code)
                ? MoreLink(
                    `${base}/configuracio`,
                    "sliders",
                    `${copy.configuracio} de ${workspace.name}`,
                  )
                : ""
            }
          </div>
          ${
            user.isAdmin
              ? html`<div class="card">
                  ${MoreLink(
                    "/administracio",
                    "shield",
                    copy.administracio,
                    "Bancs, accés i tasques",
                  )}
                </div>`
              : ""
          }`
    }
    ${ThemeSwitch(theme, "aparença-mes")}
    <div class="mes-qui">
      <span class="av av-round av-membre" aria-hidden="true">${initialOf(name)}</span>
      <span class="mes-text">
        ${name}${user.fullName ? html`<span class="t-caption">${user.email}</span>` : ""}
      </span>
      <form hx-post="/sortida" hx-swap="none" hx-disabled-elt="find button">
        ${Button({ type: "submit", variant: "ghost", size: "lg", icon: "logout", label: copy.surt })}
      </form>
    </div>
  </nav>` as Html;
}

/**
 * The open espai has no count: it is on the Revisa tab, which a swap updates.
 * The others can only change by going to them.
 */
function MoreEspai(espai: SidebarEspai, current: boolean): Html {
  const { toReview = 0, switcher } = espai;
  return html`<a
    class="mes-fila${current ? " is-actual" : ""}"
    href="/e/${espai.code}"
    ${current ? raw('aria-current="true"') : ""}
  >
    ${Dot(espai.color, true)}
    <span class="mes-text">${espai.name}</span>
    ${
      !current && toReview > 0
        ? html`<span class="count" aria-label="${reviewLabel(toReview)}">${String(toReview)}</span>`
        : ""
    }
    ${switcher && switcher.total !== null ? Amount(switcher.total, "balance") : ""}
    <span class="mes-marca">${current ? Icon("check") : ""}</span>
  </a>` as Html;
}

/**
 * The sidebar's two counters are **out-of-band targets**.
 *
 * They replace the previous application's `invalidaEspai()`, which re-fetched
 * almost everything after every mutation. Now whoever changes the number
 * returns it, and that is all. See `AGENTS.md`.
 *
 * Each id is drawn once. A second copy, on a phone tab for instance, would
 * leave the other one stuck with the old number. On a phone the stylesheet
 * moves the review one onto its tab.
 */
export function ReviewCounter(n: number, oob = false) {
  return html`<span
    ${oobAttributes("comptador-revisio", oob)}
    class="count"
    ${n > 0 ? raw(`aria-label="${reviewLabel(n)}"`) : ""}
    >${n > 0 ? String(n) : ""}</span
  >`;
}

export function AlertCounter(n: number, oob = false) {
  return html`<span
    ${oobAttributes("comptador-avisos", oob)}
    class="count${n > 0 ? " is-warn" : ""}"
    ${n > 0 ? raw(`aria-label="${alertLabel(n)}"`) : ""}
    >${n > 0 ? String(n) : ""}</span
  >`;
}

function reviewLabel(n: number): string {
  return n === 1 ? "1 per revisar" : `${n} per revisar`;
}

function alertLabel(n: number): string {
  return n === 1 ? "1 avís pendent" : `${n} avisos pendents`;
}

/** Colour dot. Only a token or a hex we already stored is written into `style`. */
export function Dot(color: string | undefined, large = false): Html {
  const safe = safeColor(color);
  const style = safe ? `background:${safe}` : "";
  return html`<span class="dot${large ? " dot-lg" : ""}" style="${style}"></span>` as Html;
}

function switcherMeta(facts: SwitcherFacts | undefined): Html {
  if (!facts || facts.accountCount === 0) return html`` as Html;
  const label =
    facts.accountCount === 1
      ? (facts.accountName ?? "Compte")
      : `${facts.accountCount} comptes`;
  if (facts.total === null) return html`<span class="meta">${label}</span>` as Html;
  return html`<span class="meta">${label} · ${Amount(facts.total, "balance")}</span>` as Html;
}

/**
 * The closed control shows the current espai. The list shows every espai the
 * person can open, each with its own dot, name and balance.
 */
export function EspaiSwitch(
  workspaces: SidebarEspai[],
  workspace: Ledger | undefined,
  oob = false,
): Html {
  return html`<details ${oobAttributes("selector-espai", oob)} class="espai-switch">
    <summary>
      ${Dot("var(--espai)", true)}
      <span class="espai-id">
        ${workspace ? workspace.name : "Tria un espai"}
        ${workspace ? switcherMeta(workspaces.find((e) => e.code === workspace.code)?.switcher) : ""}
      </span>
      ${Icon("chev-down", "sm")}
    </summary>
    <div class="espai-menu">
      ${workspaces.map(
        (e) => html`<a href="/e/${e.code}">
          ${Dot(e.color)}
          <span class="espai-id">
            ${e.name}
            ${switcherMeta(e.switcher)}
          </span>
        </a>`,
      )}
    </div>
  </details>` as Html;
}

function EspaiTools(
  workspaces: SidebarEspai[],
  workspace: Ledger | undefined,
  apple: boolean,
): Html {
  const code = workspace?.code;
  return html`<div class="side-tools">
    ${workspaces.length > 0 ? EspaiSwitch(workspaces, workspace) : ""}
    ${
      code
        ? html`<a class="cmdk" href="/e/${code}/moviments?cerca=" data-cerca>
            ${Icon("search", "sm")}
            <span>Cerca</span>
            <span class="kbd">${searchKeys(apple)}</span>
          </a>`
        : ""
    }
  </div>` as Html;
}
