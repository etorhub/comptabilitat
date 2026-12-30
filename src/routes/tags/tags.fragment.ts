/**
 * Fragments of the tags resource.
 */

import { html, raw } from "hono/html";

import { Field, type FieldErrors } from "../../components/form.ts";
import { Icon } from "../../components/ui.ts";
import type { Html } from "../../lib/html.ts";
import { balance, money } from "../../lib/format.ts";
import { sameTag, type TagSummary } from "../../services/tags.ts";
import type { TransactionsPage } from "../../services/transactions.ts";
import { MovementList } from "../transactions/transactions.fragment.ts";
import { PER_PAGE, type TagDetailQuery } from "./tags.schema.ts";

export interface TagsListProps {
  code: string;
  /** The espai's name, for when there is nothing to list. */
  workspaceName: string;
  tags: TagSummary[];
  canEdit: boolean;
  /** The tag whose row is a text field, with what was typed when it was wrong. */
  editing?: { name: string; typed?: string; errors?: FieldErrors } | undefined;
}

/** The Etiquetes section of Configuració. Its totals are in Informes. */
export function TagsList(props: TagsListProps): Html {
  const { code, workspaceName, tags, canEdit, editing } = props;
  return html`<section
    id="llista-etiquetes"
    class="card card-pad configuracio-llista"
    hx-target="this"
    hx-swap="outerHTML"
  >
    <div class="configuracio-llista-cap">
      <h2 class="t-h2">Etiquetes</h2>
      ${
        tags.length > 0
          ? html`<a class="t-small" href="/e/${code}/informes?tab=etiquetes"
              >Mira'n els totals a Informes</a
            >`
          : ""
      }
    </div>
    ${
      tags.length === 0
        ? html`<div class="empty">
            <span class="sev sev-neutral">${Icon("tag", "lg")}</span>
            <h3 class="t-h3">Encara no hi ha etiquetes a ${workspaceName}</h3>
            <p class="t-small t-2">
              Les etiquetes agrupen despeses d'un mateix projecte, com un viatge o unes obres,
              encara que siguin de categories diferents. Afegeix-ne una des de qualsevol moviment
              i en veuràs el total a Informes.
            </p>
            <a class="btn btn-sm" href="/e/${code}/moviments">Ves a Moviments</a>
          </div>`
        : html`<ul class="llista-neta">
            ${tags.map((tag) =>
              canEdit && editing !== undefined && sameTag(tag.name, editing.name)
                ? RenameTag({ code, ...editing })
                : TagRow({ code, tag, canEdit }),
            )}
          </ul>`
    }
  </section>` as Html;
}

function TagRow(props: { code: string; tag: TagSummary; canEdit: boolean }): Html {
  const { code, tag, canEdit } = props;
  const name = encodeURIComponent(tag.name);
  const count = tag.transactionCount;
  return html`<li class="li">
    <span class="sev sev-neutral">${Icon("tag")}</span>
    <div class="m-body">
      <a class="m-name" href="/e/${code}/etiquetes/${name}">${tag.name}</a>
      <span class="m-meta">${count === 1 ? "1 moviment" : `${count} moviments`}</span>
    </div>
    ${
      canEdit
        ? html`<button
              type="button"
              class="btn btn-ghost btn-sm"
              aria-label="Reanomena ${tag.name}"
              hx-get="/e/${code}/etiquetes/fragment/llista?edita=${name}"
            >
              Reanomena
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              aria-label="Esborra ${tag.name}"
              hx-post="/e/${code}/etiquetes/${name}/esborra"
              hx-confirm="Esborrar l'etiqueta «${tag.name}»? Els moviments no s'esborren: només deixen de dur-la."
            >
              Esborra
            </button>`
        : ""
    }
  </li>` as Html;
}

function RenameTag(props: {
  code: string;
  name: string;
  typed?: string;
  errors?: FieldErrors;
}): Html {
  const { code, name, typed, errors } = props;
  return html`<li class="li">
    <form
      class="arbre-form"
      hx-post="/e/${code}/etiquetes/${encodeURIComponent(name)}/reanomena"
    >
      ${Field({
        name: "nom",
        tag: "Nom de l'etiqueta",
        value: typed ?? name,
        errors,
        required: true,
        maxlength: 40,
        autofocus: true,
      })}
      <button type="submit" class="btn btn-primary btn-sm">Desa</button>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        hx-get="/e/${code}/etiquetes/fragment/llista"
        hx-params="none"
      >
        Cancel·la
      </button>
    </form>
  </li>` as Html;
}

export function DetailHeader({
  code,
  summary,
  canEdit,
}: {
  code: string;
  summary: TagSummary;
  canEdit: boolean;
}): Html {
  const cleanNegative = summary.net.startsWith("-");
  return html`<header class="capçalera">
    <p class="text-suau">
      <a href="/e/${code}/etiquetes">← Etiquetes</a>
    </p>
    <div class="capçalera-fila">
      <h1>
        <span class="etiqueta etiqueta-dada">${summary.name}</span>
      </h1>
      ${
        canEdit
          ? html`<div class="capçalera-accions">
            <button
              type="button"
              class="boto boto-discret"
              hx-post="/e/${code}/etiquetes/${encodeURIComponent(summary.name)}/esborra"
              hx-confirm="Treure «${summary.name}» de tots els moviments d'aquest espai?"
            >
              Esborra de tots els moviments
            </button>
          </div>`
          : ""
      }
    </div>
    <p class="text-suau">
      ${String(summary.transactionCount)}
      ${summary.transactionCount === 1 ? "moviment" : "moviments"} · ingressos
      ${balance(summary.income)} · despeses ${balance(summary.expenses)} · net
      <span class="${cleanNegative ? "negatiu" : "positiu"}">${money(summary.net)}</span>
    </p>
  </header>` as Html;
}

export function DetailTable({
  code,
  name,
  page,
  canEdit,
  query,
}: {
  code: string;
  name: string;
  page: TransactionsPage;
  canEdit: boolean;
  query: TagDetailQuery;
}): Html {
  const from = page.total === 0 ? 0 : page.offset + 1;
  const to = Math.min(page.offset + page.limit, page.total);
  const enc = encodeURIComponent(name);

  return html`<div id="taula-etiqueta">
    ${
      page.items.length === 0
        ? html`<p class="buit text-suau">Cap moviment amb aquesta etiqueta.</p>`
        : html`
          ${MovementList({ code, page, canEdit })}
          <nav class="paginacio" aria-label="Paginació">
            <span class="text-suau">
              ${String(from)}–${String(to)} de ${String(page.total)} · suma
              ${money(page.totalAmount)}
            </span>
            ${DetailSteps({ code, enc, query, total: page.total })}
          </nav>
        `
    }
  </div>` as Html;
}

function DetailSteps({
  code,
  enc,
  query,
  total,
}: {
  code: string;
  enc: string;
  query: TagDetailQuery;
  total: number;
}): Html {
  const last = Math.max(0, Math.ceil(total / PER_PAGE) - 1);
  const link = (p: number) => {
    const params = p > 0 ? `?pagina=${p}` : "";
    return `/e/${code}/etiquetes/${enc}/fragment/taula${params}`;
  };

  return html`<span class="passos">
    <button
      type="button"
      class="boto boto-discret"
      ${query.pagina <= 0 ? raw("disabled") : ""}
      hx-get="${link(query.pagina - 1)}"
      hx-target="#taula-etiqueta"
      hx-swap="outerHTML"
    >
      Anterior
    </button>
    <button
      type="button"
      class="boto boto-discret"
      ${query.pagina >= last ? raw("disabled") : ""}
      hx-get="${link(query.pagina + 1)}"
      hx-target="#taula-etiqueta"
      hx-swap="outerHTML"
    >
      Següent
    </button>
  </span>` as Html;
}
