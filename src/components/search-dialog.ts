/**
 * Cerca, the box. One per page of an espai, closed until it is asked for.
 *
 * The words of the shortcuts come from the server, so the first paint is
 * already right for the device. Without script the links that open it still
 * lead to the search of Moviments.
 */

import { html, raw } from "hono/html";

import type { Html } from "../lib/html.ts";
import { Icon } from "./ui.ts";

/** Apple devices press ⌘; on them Ctrl K is a text-editing key and stays one. */
export const isApple = (userAgent: string) => /Macintosh|iPhone|iPad/.test(userAgent);

export const searchKeys = (apple: boolean) => (apple ? "⌘K" : "Ctrl K");

export function SearchDialog(props: {
  code: string;
  apple: boolean;
  /** The person can open another espai. */
  hasOthers: boolean;
}): Html {
  const { code, apple, hasOthers } = props;
  return html`<dialog
    id="cerca"
    class="cerca"
    aria-label="Cerca"
    aria-modal="true"
    data-tecla="${apple ? "meta" : "ctrl"}"
  >
    <form
      id="cerca-forma"
      class="cerca-cap"
      role="search"
      action="/e/${code}/moviments"
      hx-get="/e/${code}/cerca"
      hx-target="#cerca-resultats"
      hx-trigger="input delay:150ms from:#cerca-q, change from:#cerca-tots, cerca"
      hx-sync="this:replace"
    >
      ${Icon("search")}
      <input
        id="cerca-q"
        name="q"
        type="text"
        role="combobox"
        aria-label="Cerca"
        aria-autocomplete="list"
        aria-controls="cerca-llista"
        aria-expanded="true"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        maxlength="200"
        enterkeyhint="go"
        placeholder="Comerç, import, data, categoria…"
      />
      ${
        hasOthers
          ? html`<label class="cerca-abast"
              ><input type="checkbox" id="cerca-tots" name="abast" value="tots" />Tots els
              espais</label
            >`
          : raw('<span id="cerca-tots" hidden></span>')
      }
      <button type="button" class="btn btn-ghost btn-sm" data-tanca>
        <span class="nomes-gran">Esc</span><span class="nomes-mobil">Cancel·la</span>
      </button>
    </form>
    <p class="notice is-neg" id="cerca-error" role="alert" hidden>
      No s'ha pogut cercar. Torna-ho a provar.
    </p>
    <div id="cerca-resultats"></div>
    <div class="cerca-peu nomes-gran" aria-hidden="true">
      <span><span class="kbd">↑</span><span class="kbd">↓</span> Mou-te</span>
      <span><span class="kbd">↵</span> Obre</span>
      <span><span class="kbd">${apple ? "⌘↵" : "Ctrl ↵"}</span> Obre-ho a Moviments</span>
      <span><span class="kbd">Tab</span> Canvia de grup</span>
      <span class="cerca-privat">Es cerca a la teva base de dades</span>
    </div>
  </dialog>` as Html;
}
