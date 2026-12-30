/**
 * User fragments.
 */

import { html, raw } from "hono/html";

import { Field, Checkbox, type FieldErrors } from "../../components/form.ts";
import { Dot } from "../../components/layout.ts";
import { Icon, StatusPill } from "../../components/ui.ts";
import {
  LEDGER_ROLES,
  type Ledger,
  type LedgerRole,
  type User,
} from "../../db/schema/index.ts";
import type { Html } from "../../lib/html.ts";
import { oobAttributes } from "../../lib/oob.ts";

const ROLE_NAMES: Record<LedgerRole, string> = {
  viewer: "Pot veure",
  editor: "Pot classificar",
  admin: "Pot configurar",
};

const ADMIN_LABEL = "Administra la instal·lació (bancs i persones)";

export interface UserView extends User {
  /** Workspaces they can access, with the role. */
  access: { ledgerId: number; code: string; name: string; role: LedgerRole }[];
}

export interface ListProps {
  userList: UserView[];
  workspaces: Ledger[];
  me: number;
  oob?: boolean;
}

/**
 * People by espai. Each cell is a select that saves on its own and names one
 * person and one espai, so nothing else can change with it.
 */
export function List({ userList, workspaces, me, oob = false }: ListProps): Html {
  return html`<section ${oobAttributes("llista-usuaris", oob)} class="card admin-taula admin-acces${workspaces.length > 4 ? " is-molts" : ""}">
    <div class="card-head">
      <h2 class="t-h2">Accés als espais</h2>
      <button
        type="button"
        class="btn btn-sm"
        hx-get="/usuaris/fragment/nou"
        hx-target="#form-usuari"
        hx-swap="outerHTML"
      >
        ${Icon("plus", "sm")}Convida algú
      </button>
    </div>
    ${CreateSlot()}
    <dl class="admin-rols">
      <div><dt>${ROLE_NAMES.viewer}</dt><dd>Només lectura.</dd></div>
      <div><dt>${ROLE_NAMES.editor}</dt><dd>També posa categories i etiquetes.</dd></div>
      <div><dt>${ROLE_NAMES.admin}</dt><dd>També la configuració de l'espai.</dd></div>
    </dl>
    <div class="tbl-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th scope="col">Persona</th>
            ${workspaces.map(
              (workspace) =>
                html`<th scope="col">
                  <span class="admin-espai">${Dot(workspace.color)}${workspace.name}</span>
                </th>`,
            )}
            <th scope="col"><span class="visualment-ocult">Accions</span></th>
          </tr>
        </thead>
        <tbody>
          ${userList.map((user) => Row({ user, workspaces, me }))}
        </tbody>
      </table>
    </div>
    <div class="card-foot">
      <p class="t-caption">
        Cada canvi es desa sol i val des del moment que el fas. El nom, la contrasenya, qui
        administra la instal·lació i la desactivació són al menú de cada persona.
      </p>
    </div>
  </section>` as Html;
}

export interface RowProps {
  user: UserView;
  workspaces: Ledger[];
  me: number;
}

export function Row({ user, workspaces, me }: RowProps): Html {
  const base = `/usuaris/${user.id}`;
  const isMe = user.id === me;
  const name = user.fullName || user.email;
  const target = html`hx-target="#usuari-${user.id}" hx-swap="outerHTML"`;

  return html`<tr id="usuari-${user.id}" class="${user.isActive ? "" : "is-inactiu"}">
    <td class="admin-persona">
      <div class="m">
        <span class="av av-round${isMe ? " av-membre" : ""}" aria-hidden="true"
          >${name.slice(0, 1).toLocaleUpperCase("ca")}</span
        >
        <div class="m-body">
          <span class="m-name">${name}${isMe ? " (tu)" : ""}</span>
          <span class="m-meta">${user.email}</span>
          ${
            user.isAdmin || !user.isActive
              ? html`<span class="admin-estat">
                  ${
                    user.isAdmin
                      ? StatusPill({
                          tone: "info",
                          label: "Administra la instal·lació",
                          icon: "shield",
                        })
                      : ""
                  }
                  ${user.isActive ? "" : StatusPill({ tone: "neutral", label: "Desactivat" })}
                </span>`
              : ""
          }
        </div>
      </div>
    </td>
    ${workspaces.map((workspace) => {
      const role = user.access.find((a) => a.ledgerId === workspace.id)?.role;
      return html`<td class="admin-cel">
        <span class="admin-espai admin-cel-espai" aria-hidden="true"
          >${Dot(workspace.color)}${workspace.name}</span
        >
        <select
          class="select${role ? "" : " is-buit"}"
          name="role"
          id="acces-${user.id}-${workspace.id}"
          aria-label="Accés de ${name} a ${workspace.name}"
          autocomplete="off"
          hx-post="${base}/acces"
          hx-vals="${JSON.stringify({ ledger_id: workspace.id })}"
          hx-trigger="change"
          ${target}
        >
          <option value="" ${role ? "" : raw("selected")}>Sense accés</option>
          ${LEDGER_ROLES.map(
            (option) =>
              html`<option value="${option}" ${role === option ? raw("selected") : ""}>
                ${ROLE_NAMES[option]}
              </option>`,
          )}
        </select>
      </td>`;
    })}
    <td class="r admin-accions">
      <details class="accions-fila" name="accions-usuari">
        <summary class="btn btn-ghost btn-sm btn-icon" aria-label="Accions per a ${name}">
          ${Icon("more", "sm")}
        </summary>
        <div class="accions-menu">
          <button type="button" hx-get="${base}/fragment/edicio" ${target}>
            Nom i administració
          </button>
          <button type="button" hx-get="${base}/fragment/contrasenya" ${target}>
            Reinicia la contrasenya
          </button>
          ${
            isMe
              ? ""
              : html`<button type="button" hx-post="${base}/estat" ${target}>
                  ${user.isActive ? "Desactiva" : "Torna a activar"}
                </button>`
          }
        </div>
      </details>
    </td>
  </tr>` as Html;
}

/** A row turned into a form. It takes the whole width, whatever the espais are. */
function FormRow(props: { id: number; action: string; children: unknown }): Html {
  const { id, action, children } = props;
  return html`<tr id="usuari-${id}">
    <td colspan="99">
      <form
        class="arbre-form"
        hx-post="${action}"
        hx-target="#usuari-${id}"
        hx-swap="outerHTML"
      >
        ${children}
        <button type="submit" class="btn btn-primary btn-sm">Desa</button>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          hx-get="/usuaris/${id}/fragment/fila"
          hx-params="none"
          hx-target="#usuari-${id}"
          hx-swap="outerHTML"
        >
          Cancel·la
        </button>
      </form>
    </td>
  </tr>` as Html;
}

export interface UserFormProps {
  user: User;
  me: number;
  errors?: FieldErrors | undefined;
}

/** Name and installation admin. The matrix cannot reach this one. */
export function EditRow({ user, me, errors }: UserFormProps): Html {
  return FormRow({
    id: user.id,
    action: `/usuaris/${user.id}`,
    children: html`${Field({
      name: "full_name",
      id: `u${user.id}-full_name`,
      tag: `Nom de ${user.email}`,
      value: user.fullName,
      errors,
      autocomplete: "off",
      autofocus: true,
    })}
    ${
      user.id === me
        ? html`<input type="hidden" name="is_admin" value="on" />`
        : Checkbox({ name: "is_admin", tag: ADMIN_LABEL, marked: user.isAdmin })
    }`,
  });
}

export function PasswordRow({ user, errors }: Omit<UserFormProps, "me">): Html {
  return FormRow({
    id: user.id,
    action: `/usuaris/${user.id}/contrasenya`,
    children: Field({
      name: "password",
      id: `u${user.id}-password`,
      tag: `Contrasenya nova per a ${user.email}`,
      type: "password",
      errors,
      required: true,
      autocomplete: "new-password",
      autofocus: true,
      help: "Com a mínim 10 caràcters. Li tanca totes les sessions obertes.",
    }),
  });
}

/** Where «Convida algú» opens. */
export function CreateSlot(): Html {
  return html`<div id="form-usuari" hidden></div>` as Html;
}

export interface CreateFormProps {
  errors?: FieldErrors | undefined;
  values?: { email?: string; full_name?: string } | undefined;
}

export function CreateForm({ errors, values }: CreateFormProps): Html {
  return html`<form
    id="form-usuari"
    class="arbre-form arbre-nova"
    hx-post="/usuaris"
    hx-target="#form-usuari"
    hx-swap="outerHTML"
  >
    <p class="t-small t-2">
      No s'envia cap correu: passa-li tu la contrasenya. Entra sense accés a cap espai fins que
      n'hi donis a la taula.
    </p>
    ${Field({
      name: "email",
      tag: "Correu",
      type: "email",
      value: values?.email ?? "",
      errors,
      required: true,
      autocomplete: "off",
      autofocus: true,
    })}
    ${Field({
      name: "full_name",
      tag: "Nom",
      value: values?.full_name ?? "",
      errors,
      autocomplete: "off",
    })}
    ${Field({
      name: "password",
      tag: "Contrasenya",
      type: "password",
      errors,
      required: true,
      autocomplete: "new-password",
      help: "Com a mínim 10 caràcters.",
    })}
    <button type="submit" class="btn btn-primary btn-sm">Crea-li el compte</button>
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      hx-get="/usuaris/fragment/tanca"
      hx-params="none"
    >
      Cancel·la
    </button>
    ${Checkbox({ name: "is_admin", tag: ADMIN_LABEL })}
  </form>` as Html;
}
