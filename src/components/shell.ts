/**
 * The layout without a sidebar: the login page and the error pages.
 *
 * There is no `hx-headers` with the CSRF token because there is no session yet
 * to derive it from. The login form carries its own hidden field; it is the
 * only form in the application that does.
 */

import { html, raw } from "hono/html";
import { themeAttribute, themeHead, type ThemeChoice } from "../lib/appearance.ts";
import { staticHref } from "../lib/static-files.ts";
import type { Html } from "../lib/html.ts";

export interface ShellProps {
  title: string;
  children: unknown;
  /** Logged-out pages follow the cookie. Sistema leaves the attribute off. */
  theme?: ThemeChoice;
  /** The page brings its own `<main>`: the login page fills the window. */
  bare?: boolean;
}

export function Shell(props: ShellProps): Html {
  const theme = props.theme ?? "system";
  return html`<!doctype html>
    <html lang="ca" ${raw(themeAttribute(theme))}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        ${raw(themeHead(theme))}
        <title>${props.title} · Comptabilitat</title>
        <link rel="icon" href="${staticHref("favicon.svg")}" />
        <link rel="stylesheet" href="${staticHref("tokens.css")}" />
        <link rel="stylesheet" href="${staticHref("components.css")}" />
        <link rel="stylesheet" href="${staticHref("app.css")}" />
        <script src="${staticHref("htmx.min.js")}" defer></script>
      </head>
      <body class="app">
        ${
          props.bare
            ? props.children
            : html`<main class="main">
                <div class="container" style="max-width: 420px; padding-top: 12vh">
                  ${props.children}
                </div>
              </main>`
        }
        <div id="toast" aria-live="polite"></div>
        <script>
          document.body.addEventListener("htmx:beforeSwap", function (e) {
            var codi = e.detail.xhr.status;
            if (codi >= 400 && codi < 500) {
              e.detail.shouldSwap = true;
              e.detail.isError = false;
            }
          });
        </script>
      </body>
    </html>` as Html;
}

/** The 404 page. The same one whether it does not exist or you have no access. */
export function NotFoundPage(theme: ThemeChoice = "system"): Html {
  return Shell({
    theme,
    title: "No s'ha trobat",
    children: html`
      <h1 class="page-title">No s'ha trobat</h1>
      <p class="page-sub">
        La pàgina que busques no existeix, o no hi tens accés. Si creus que hi
        hauries de poder entrar, demana-ho a qui administri la instal·lació.
      </p>
      <p><a class="btn btn-primary" href="/">Torna a l'inici</a></p>
    `,
  });
}

export function ErrorPage(message: string, theme: ThemeChoice = "system"): Html {
  return Shell({
    theme,
    title: "Error",
    children: html`
      <h1 class="page-title">Hi ha hagut un error</h1>
      <p class="page-sub">${message}</p>
      <p><a class="btn btn-primary" href="/">Torna a l'inici</a></p>
    `,
  });
}
