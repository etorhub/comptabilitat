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
import { VERSION } from "../lib/version.ts";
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
  /** Administració: its own menu. Usuaris, connexions, tasques. */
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
  /** Subministraments has something in it. */
  hasUtilities?: boolean;
  /** The browser says it is an Apple one: the shortcuts are ⌘ instead of Ctrl. */
  apple?: boolean;
  /** The section in the phone bar, for a page the menu has no link to. */
  section?: string;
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
 * - `pagehide`: closes the phone menu, or the browser's back button would
 *   bring the page back with it open on top.
 * - `pageshow`: a page the browser froze and brings back whole is asked for
 *   again. `no-store` does not stop every browser from freezing it, and its
 *   figures may be from before the last change.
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
window.addEventListener("pagehide", function () {
  var menu = document.getElementById("menu");
  if (menu && menu.matches(":popover-open")) menu.hidePopover();
});
window.addEventListener("pageshow", function (e) {
  if (e.persisted) window.location.reload();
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
    hasUtilities = false,
    path = "",
    admin = false,
    legacy = true,
    apple = false,
  } = props;

  const theme = parseTheme(user.theme);
  const menu = menuOf({
    workspaces,
    workspace,
    toReview,
    newAlerts,
    hasUtilities,
    path,
    admin,
  });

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
        class="${workspace ? "app" : "app is-admin"}"
        hx-headers='{"${raw(CSRF_HEADER)}": "${csrfToken}"}'
      >
        <a class="salta" href="#contingut">Ves al contingut</a>
        ${PhoneBar({ workspace, admin, anyEspai: workspaces.length > 0, section: menu.active?.text ?? props.section ?? title })}
        <div class="shell">
          <div class="shell-side" id="menu" popover>
            ${Sidebar({ user, workspaces, workspace, admin, theme, apple, menu, atHome: path === "/" })}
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

interface MenuProps {
  workspaces: SidebarEspai[];
  workspace?: Ledger | undefined;
  toReview: number;
  newAlerts: number;
  hasUtilities: boolean;
  path: string;
  admin: boolean;
}

interface SidebarProps extends Pick<MenuProps, "workspaces" | "workspace" | "admin"> {
  user: User;
  theme: ThemeChoice;
  apple: boolean;
  menu: Menu;
  /** Inici is open: the brand is its link. */
  atHome: boolean;
}

/**
 * Which menu link is the current page.
 *
 * The **longest** match wins, not the first: `/administracio` is the start of
 * `/administracio/bancs`. Resum is the start of every page of the espai, so it
 * only matches itself: a page with no link of its own is not Resum.
 */
function activeLink(items: NavItem[], url: string): NavItem | undefined {
  const path = url.split("?")[0] ?? "";
  const found = items.filter(
    ({ href, exact }) => path === href || (!exact && path.startsWith(`${href}/`)),
  );
  return found.toSorted((a, b) => b.href.length - a.href.length)[0];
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
  exact?: boolean;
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

function EspaiLink(espai: SidebarEspai): Html {
  return html`<a class="nav-item" href="/e/${espai.code}">
    ${Dot(espai.color, true)}
    <span>${espai.name}</span>
    ${
      espai.toReview
        ? html`<span class="count" aria-label="${reviewLabel(espai.toReview)}"
            >${String(espai.toReview)}</span
          >`
        : ""
    }
  </a>` as Html;
}

const savingsLink = (workspace: Ledger): NavItem => ({
  href: `/e/${workspace.code}/estalvi`,
  text: copy.estalvi,
  icon: "wallet",
});

/** Estalvi in the sidebar. Empty where the espai has it off. */
export function SavingsNav(workspace: Ledger, current = false, oob = false): Html {
  return html`<div class="nav-opcional" ${oobAttributes("nav-estalvi", oob)}>
    ${workspace.savingsEnabled ? NavLink(savingsLink(workspace), current) : ""}
  </div>` as Html;
}

/**
 * The pages of the espai. Out of band when its kind changes: from
 * Configuració, which is not one of them, so none is the current one.
 */
export function EspaiNav(props: Omit<MenuProps, "workspaces" | "path" | "admin">): Html {
  const { workspace } = props;
  return PageLinks(
    menuOf({ ...props, workspaces: [], path: "", admin: false }).links,
    workspace,
    undefined,
    true,
  );
}

function PageLinks(
  links: NavItem[],
  workspace: Ledger | undefined,
  active: string | undefined,
  oob = false,
): Html {
  return html`<div class="nav" ${oobAttributes("nav-espai", oob)}>
    ${links.map(
      (item) => html`${NavLink(item, item.href === active)}
      ${
        workspace && item.href === `/e/${workspace.code}/previsio`
          ? SavingsNav(workspace, active === savingsLink(workspace).href)
          : ""
      }`,
    )}
  </div>` as Html;
}

interface Menu {
  links: NavItem[];
  espaiLinks: NavItem[];
  adminLinks: NavItem[];
  /** The section this page belongs to: marked in the menu, named in the phone bar. */
  active: NavItem | undefined;
}

function menuOf(props: MenuProps): Menu {
  const { workspaces, workspace, toReview, newAlerts, hasUtilities, path, admin } = props;
  const code = workspace?.code;
  const utilities = `/e/${code}/subministraments`;
  // A personal espai rarely pays them. Cerca still opens the page, and there
  // the link is drawn: it is where one starts following a category.
  const showUtilities =
    workspace?.kind === "expenses" || hasUtilities || path.startsWith(utilities);

  const links: NavItem[] = code
    ? [
        { href: `/e/${code}`, text: copy.resum, icon: "grid", exact: true },
        {
          href: `/e/${code}/moviments`,
          text: copy.moviments,
          icon: "list",
          counter: ReviewCounter(toReview),
        },
        ...(workspace?.kind === "expenses"
          ? [{ href: `/e/${code}/rebuts`, text: copy.rebuts, icon: "calendar" as const }]
          : []),
        { href: `/e/${code}/previsio`, text: copy.previsio, icon: "trend" },
        ...(workspace?.kind === "personal"
          ? [
              {
                href: `/e/${code}/subscripcions`,
                text: copy.subscripcions,
                icon: "repeat" as const,
              },
            ]
          : []),
        { href: `/e/${code}/informes`, text: "Informes", icon: "bars" },
        ...(showUtilities
          ? [{ href: utilities, text: copy.subministraments, icon: "bolt" as const }]
          : []),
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

  const shown = admin
    ? adminLinks
    : [...links, ...espaiLinks, ...(workspace ? [savingsLink(workspace)] : [])];

  return { links, espaiLinks, adminLinks, active: activeLink(shown, path) };
}

function Sidebar(props: SidebarProps) {
  const { user, workspaces, workspace, apple, admin, theme, menu, atHome } = props;
  const { links, espaiLinks, adminLinks } = menu;
  const active = menu.active?.href;
  const code = workspace?.code;
  // Outside an espai there is no switcher: the espais are the menu.
  const espais =
    code || workspaces.length === 0
      ? ""
      : html`<div class="nav">
          <div class="nav-label">Espais</div>
          ${workspaces.map(EspaiLink)}
        </div>`;

  const initial = initialOf(user.fullName || user.email);
  const name = user.fullName || user.email;

  return html`<nav class="side" aria-label="Navegació principal">
    <div class="brand">
      <a
        class="brand-inici${atHome ? " is-active" : ""}"
        href="/"
        aria-label="Comptabilitat: ${copy.inici}"
        ${atHome ? raw('aria-current="page"') : ""}
      >
        <span class="brand-mark">${MARK}</span>
        Comptabilitat
      </a>
      <button
        type="button"
        class="btn btn-ghost btn-icon nomes-mobil"
        popovertarget="menu"
        popovertargetaction="hide"
        aria-label="Tanca el menú"
      >
        ${Icon("x")}
      </button>
    </div>

    ${
      admin
        ? html`<div class="nav">
            <div class="nav-label">Administració</div>
            <p class="t-caption nav-nota">Afecta tota la instal·lació, no un espai.</p>
            ${adminLinks.map((item) => NavLink(item, item.href === active))}
            </div>
            ${espais}`
        : html`${code ? EspaiTools(workspaces, workspace, apple) : espais}
          ${PageLinks(links, workspace, active)}
          ${
            espaiLinks.length > 0
              ? html`<div class="nav">
                  <div class="nav-label">Espai</div>
                  ${espaiLinks.map((item) => NavLink(item, item.href === active))}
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
        ${
          user.isAdmin
            ? html`<a
                class="btn btn-ghost btn-icon side-admin${admin ? " is-active" : ""}"
                href="/administracio"
                title="${copy.administracio}"
                aria-label="${copy.administracio}"
                >${Icon("shield")}</a
              >`
            : ""
        }
      </div>
      ${ThemeSwitch(theme, "aparença-menu")}
      <span class="t-caption">v${VERSION}</span>
      <form hx-post="/sortida" hx-swap="none" hx-disabled-elt="find button">
        ${Button({ type: "submit", variant: "ghost", size: "sm", block: true, label: "Tanca la sessió" })}
      </form>
    </div>
  </nav>` as Html;
}

/** The espai's name in the phone bar. Its dot follows `EspaiColor`. */
export function PhoneEspai(workspace: Ledger, oob = false): Html {
  return html`<span ${oobAttributes("espai-dalt", oob)}
    >${Dot("var(--espai)")}<span>${workspace.name}</span></span
  >` as Html;
}

/**
 * The head of every page on a phone: the menu, the section and the espai, which
 * opens the menu too, because the espais are there.
 *
 * Under 800px the sidebar is a popover that this opens: the browser gives it
 * Esc, the tap outside and the focus, with no script. It is the same sidebar,
 * so no link or counter is drawn twice.
 */
function PhoneBar(props: {
  workspace: Ledger | undefined;
  admin: boolean;
  anyEspai: boolean;
  section: string;
}): Html {
  const { workspace, admin, anyEspai, section } = props;
  return html`<header class="dalt">
    <button
      type="button"
      class="btn btn-ghost btn-icon dalt-menu"
      popovertarget="menu"
      aria-label="Menú"
    >
      ${Icon("menu", "xl")}
    </button>
    <span class="dalt-seccio">${section}</span>
    <button type="button" class="dalt-espai" popovertarget="menu">
      ${workspace ? PhoneEspai(workspace) : admin ? copy.administracio : anyEspai ? "Tots els espais" : "Comptabilitat"}
    </button>
  </header>` as Html;
}

/**
 * The sidebar's two counters are **out-of-band targets**.
 *
 * They replace the previous application's `invalidaEspai()`, which re-fetched
 * almost everything after every mutation. Now whoever changes the number
 * returns it, and that is all. See `AGENTS.md`.
 *
 * Each id is drawn once. A second copy, in the phone bar for instance, would
 * leave the other one stuck with the old number. With the phone menu closed,
 * the stylesheet puts a dot on its button while either has something in it.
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
 * person can open, each with its own dot, name and balance. On a phone it also
 * says what the others have to review: the open one's count is on Moviments.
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
          ${
            e.code !== workspace?.code && e.toReview
              ? html`<span class="count nomes-mobil" aria-label="${reviewLabel(e.toReview)}"
                  >${String(e.toReview)}</span
                >`
              : ""
          }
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
