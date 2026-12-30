/**
 * Category fragments.
 *
 * Everything is one piece, `#arbre-categories`: the switch between despeses and
 * ingressos, the empties and the rows. The requests made from inside carry what
 * it is showing, so whatever comes back is drawn the same way.
 */

import { html, raw } from "hono/html";

import { Field, Select, type FieldErrors } from "../../components/form.ts";
import { Amount, Badge, Icon } from "../../components/ui.ts";
import type { CategoryKind } from "../../db/schema/index.ts";
import { categoryColor } from "../../lib/category-color.ts";
import type { Html } from "../../lib/html.ts";
import { oobAttributes } from "../../lib/oob.ts";
import type { CategoryGroup, CategoryView, NodeCategory } from "../../services/categories.ts";
import { treeViewToQuery, type TreeView } from "./categories.schema.ts";

export interface TreeProps {
  code: string;
  tree: Record<CategoryKind, NodeCategory[]>;
  view: TreeView;
  canEdit: boolean;
  /** Return it out of band when the change comes from elsewhere on the page. */
  oob?: boolean;
}

const isEmpty = (category: CategoryView) => category.transactionCount === 0;

export function Tree({ code, tree, view, canEdit, oob = false }: TreeProps): Html {
  const base = `/e/${code}/categories/fragment`;
  const nodes = tree[view.kind];
  const empties = nodes.flatMap((node) => [node, ...node.children]).filter(isEmpty).length;
  const shown = view.showEmpty ? nodes : nodes.filter((node) => !isEmpty(node));
  const hidden = nodes.filter((node) => !shown.includes(node));

  const show = (kind: TreeView["kind"], label: string) => {
    const active = kind === view.kind;
    const query = treeViewToQuery({ ...view, kind }).slice(1);
    return html`<button
      type="button"
      class="${active ? "is-active" : ""}"
      aria-pressed="${active ? "true" : "false"}"
      hx-get="${base}/arbre${query ? `?${query}` : ""}"
      hx-params="none"
      hx-target="#arbre-categories"
      hx-swap="outerHTML"
    >
      ${label}
    </button>`;
  };

  return html`<section
    ${oobAttributes("arbre-categories", oob)}
    class="card arbre-categories"
    hx-include="#arbre-categories [data-vista]"
  >
    <input
      type="hidden"
      name="tipus"
      value="${view.kind === "income" ? "ingressos" : "despeses"}"
      data-vista
    />
    <div class="card-head">
      <div class="toolbar">
        <h2 class="t-h2">Categories</h2>
        <div class="seg" role="group" aria-label="Tipus">
          ${show("expense", "Despeses")} ${show("income", "Ingressos")}
        </div>
      </div>
      <div class="toolbar">
        <label class="check t-small">
          <input
            type="checkbox"
            name="buides"
            value="1"
            data-vista
            ${view.showEmpty ? raw("checked") : ""}
            hx-get="${base}/arbre"
            hx-target="#arbre-categories"
            hx-swap="outerHTML"
          />
          Mostra les buides (${String(empties)})
        </label>
        ${
          canEdit
            ? html`<button
              type="button"
              class="btn btn-sm"
              hx-get="${base}/nova"
              hx-target="#nova-categoria"
              hx-swap="outerHTML"
            >
              ${Icon("plus", "sm")}Nova categoria
            </button>`
            : ""
        }
      </div>
    </div>
    ${NewCategorySlot()}
    <div class="tbl-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th scope="col">Categoria</th>
            <th scope="col" class="r">Moviments</th>
            <th scope="col" class="r">Total</th>
            ${canEdit ? html`<th scope="col"><span class="visualment-ocult">Accions</span></th>` : ""}
          </tr>
        </thead>
        ${shown.map((node) => Group({ code, node, view, canEdit }))}
        ${
          shown.length === 0
            ? html`<tbody>
              <tr>
                <td colspan="4" class="t-muted">Cap categoria té moviments encara.</td>
              </tr>
            </tbody>`
            : ""
        }
        ${
          hidden.length > 0
            ? html`<tbody>
              ${EmptyLine(hidden, "")}
            </tbody>`
            : ""
        }
      </table>
    </div>
    ${
      canEdit
        ? html`<div class="card-foot">
          <span class="t-caption"
            >Fes clic en un nom per canviar-lo. Esborrar una categoria amb moviments et demana
            on moure'ls.</span
          >
        </div>`
        : ""
    }
  </section>` as Html;
}

/** The empties, in one line that names them. */
function EmptyLine(categories: CategoryView[], cls: string): Html {
  const count = categories.length === 1 ? "1 buida" : `${categories.length} buides`;
  return html`<tr class="${cls}">
    <td colspan="4" class="arbre-buides">
      + ${count}: ${categories.map((category) => category.name).join(", ")}
    </td>
  </tr>` as Html;
}

/** A parent and its children. Folding it is a checkbox: the rows are always there. */
function Group(props: {
  code: string;
  node: NodeCategory;
  view: TreeView;
  canEdit: boolean;
}): Html {
  const { code, node, view, canEdit } = props;
  const shown = view.showEmpty
    ? node.children
    : node.children.filter((child) => !isEmpty(child));
  const hidden = node.children.filter((child) => !shown.includes(child));

  return html`<tbody>
    ${Row({ code, category: node, canEdit, child: false, folded: view.folded.includes(node.id), foldable: node.children.length > 0 })}
    ${shown.map((child) => Row({ code, category: child, canEdit, child: true }))}
    ${hidden.length > 0 ? EmptyLine(hidden, "filla") : ""}
  </tbody>` as Html;
}

export interface RowProps {
  code: string;
  category: CategoryView;
  canEdit: boolean;
  child: boolean;
  foldable?: boolean;
  folded?: boolean;
}

/** A row of the table. This is what is redrawn when the name changes. */
export function Row(props: RowProps): Html {
  const { code, category, canEdit, child, foldable = false, folded = false } = props;
  const base = `/e/${code}/categories/${category.id}/fragment`;
  const swap = html`hx-target="#categoria-${category.id}" hx-swap="outerHTML"`;

  return html`<tr id="categoria-${category.id}" class="${child ? "filla" : "pare"}">
    <th scope="row">
      <span class="arbre-nom">
        ${
          foldable
            ? html`<label class="arbre-plega"
              ><input
                type="checkbox"
                name="plegada"
                value="${category.id}"
                class="visualment-ocult"
                aria-label="Plega ${category.name}"
                data-vista
                ${folded ? raw("checked") : ""}
              />${Icon("chev-down", "sm")}</label
            >`
            : ""
        }
        ${
          child
            ? ""
            : html`<span
              class="dot dot-lg"
              style="background:${categoryColor(category.color)}"
            ></span>`
        }
        ${
          canEdit
            ? html`<button
              type="button"
              class="arbre-reanomena"
              title="Canvia el nom"
              hx-get="${base}/edicio"
              ${swap}
            >
              ${category.name}
            </button>`
            : html`<span>${category.name}</span>`
        }
        ${category.isSystem ? "" : Badge("Pròpia")}
      </span>
    </th>
    <td class="r num">${String(category.transactionCount)}</td>
    <td class="r">${Amount(category.totalAmount)}</td>
    ${
      canEdit
        ? html`<td class="r">
          <details class="accions-fila" name="accions-categoria">
            <summary
              class="btn btn-ghost btn-sm btn-icon"
              aria-label="Accions per a ${category.name}"
            >
              ${Icon("more", "sm")}
            </summary>
            <div class="accions-menu">
              <button type="button" hx-get="${base}/edicio" ${swap}>Reanomena</button>
              ${
                category.isProtected
                  ? html`<span class="t-caption"
                    >No es pot esborrar: l'aplicació la fa servir.</span
                  >`
                  : html`<button type="button" hx-get="${base}/esborra" ${swap}>
                    Esborra
                  </button>`
              }
            </div>
          </details>
        </td>`
        : ""
    }
  </tr>` as Html;
}

/** What puts the row back as it was. */
function Cancel({ code, category }: { code: string; category: CategoryView }): Html {
  return html`<button
    type="button"
    class="btn btn-ghost btn-sm"
    hx-get="/e/${code}/categories/${category.id}/fragment/fila"
    hx-target="#categoria-${category.id}"
    hx-swap="outerHTML"
  >
    Cancel·la
  </button>` as Html;
}

/** The row turned into a text field, for renaming it without leaving. */
export function EditRow(props: {
  code: string;
  category: CategoryView;
  typed?: string | undefined;
  errors?: FieldErrors | undefined;
}): Html {
  const { code, category, typed, errors } = props;
  return html`<tr id="categoria-${category.id}">
    <td colspan="4">
      <form
        class="arbre-form"
        hx-patch="/e/${code}/categories/${category.id}"
        hx-target="#categoria-${category.id}"
        hx-swap="outerHTML"
      >
        ${Field({
          name: "name",
          id: `nom-${category.id}`,
          tag: "Nom",
          value: typed ?? category.name,
          errors,
          required: true,
          maxlength: 120,
          autofocus: true,
        })}
        <button type="submit" class="btn btn-primary btn-sm">Desa</button>
        ${Cancel({ code, category })}
      </form>
    </td>
  </tr>` as Html;
}

/** The question before deleting: where the movements go, when there are any. */
export function DeleteRow(props: {
  code: string;
  category: CategoryView;
  /** Movements filed under it, the transfers too. */
  used: number;
  groups: CategoryGroup[];
}): Html {
  const { code, category, used, groups } = props;
  const count = used === 1 ? "1 moviment" : `${used} moviments`;

  return html`<tr id="categoria-${category.id}">
    <td colspan="4">
      <form
        class="arbre-form"
        hx-delete="/e/${code}/categories/${category.id}"
        hx-target="#categoria-${category.id}"
        hx-swap="outerHTML"
      >
        <p>
          ${
            used === 0
              ? html`Esborrar <b>${category.name}</b>? No té cap moviment.`
              : html`<b>${category.name}</b> té ${count}. No s'esborren: tria on van.`
          }
        </p>
        ${
          used === 0
            ? ""
            : Select({
                name: "destinacio",
                id: `destinacio-${category.id}`,
                tag: "Mou-los a",
                groups,
                empty: "Tria una categoria",
                attributes: "required",
              })
        }
        <button type="submit" class="btn btn-danger btn-sm">
          ${used === 0 ? "Esborra" : "Mou i esborra"}
        </button>
        ${Cancel({ code, category })}
      </form>
    </td>
  </tr>` as Html;
}

/** A deleted category disappears from the table. */
export function DeletedRow(id: number): Html {
  return html`<tr id="categoria-${id}" hidden></tr>` as Html;
}

/** Where «Nova categoria» opens. */
export function NewCategorySlot(): Html {
  return html`<div id="nova-categoria" hidden></div>` as Html;
}

export interface CreateFormProps {
  code: string;
  kind: TreeView["kind"];
  parents: { id: number; name: string }[];
  errors?: FieldErrors | undefined;
  values?: { name: string; parent_id: string } | undefined;
}

export function CreateForm({ code, kind, parents, errors, values }: CreateFormProps): Html {
  return html`<form
    id="nova-categoria"
    class="arbre-form arbre-nova"
    hx-post="/e/${code}/categories"
    hx-target="#nova-categoria"
    hx-swap="outerHTML"
  >
    <input type="hidden" name="kind" value="${kind}" />
    ${Field({
      name: "name",
      tag: "Nom",
      value: values?.name ?? "",
      errors,
      required: true,
      maxlength: 120,
      autofocus: true,
    })}
    ${Select({
      name: "parent_id",
      tag: "Dins de",
      value: values?.parent_id ?? "",
      options: parents.map((parent) => ({ value: parent.id, text: parent.name })),
      empty: "Cap: és una categoria principal",
      errors,
      help: "Hereta el color i el tipus del pare.",
    })}
    <button type="submit" class="btn btn-primary btn-sm">Crea-la</button>
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      hx-get="/e/${code}/categories/fragment/arbre"
      hx-params="not name,parent_id,kind"
      hx-target="#arbre-categories"
      hx-swap="outerHTML"
    >
      Cancel·la
    </button>
  </form>` as Html;
}
