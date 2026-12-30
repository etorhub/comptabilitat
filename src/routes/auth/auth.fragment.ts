/**
 * Authentication fragments.
 *
 * The sign-in form is the only one in the whole application that carries the
 * hidden `_csrf` field: when it is drawn there is no session yet, and
 * therefore neither is the `hx-headers` of the `<body>` the rest inherit.
 *
 * On top of that it is submitted as an ordinary form (`method="post"`), not
 * over HTMX: after signing in a real navigation is needed, with the new
 * cookie, and not a swap of a piece of the page.
 */

import { html, raw } from "hono/html";
import type { Html } from "../../lib/html.ts";

import { Field, fieldError, FormError, type FieldErrors } from "../../components/form.ts";
import { Button } from "../../components/ui.ts";
import { CSRF_FIELD } from "../../lib/csrf.ts";

export interface LoginFormProps {
  /** Single-use token for the sign-in form (see `auth.routes.ts`). */
  csrfToken: string;
  target?: string;
  email?: string;
  errors?: FieldErrors | undefined;
}

export function LoginForm(props: LoginFormProps): Html {
  const { csrfToken, target = "/", email = "", errors } = props;

  const failed = fieldError(errors, "_");
  const invalid = (field: string) => {
    const message = fieldError(errors, field);
    return {
      state: message || failed ? raw('aria-invalid="true"') : "",
      described: message ? raw(`aria-describedby="${field}-error"`) : "",
      help: message
        ? html`<p class="help is-invalid" id="${field}-error" role="alert">${message}</p>`
        : "",
    };
  };
  const mail = invalid("email");
  const secret = invalid("password");

  return html`<form method="post" action="/entrada">
    <input type="hidden" name="${raw(CSRF_FIELD)}" value="${csrfToken}" />
    <input type="hidden" name="desti" value="${target}" />

    ${FormError(errors)}
    <div class="field${mail.state ? " is-invalid" : ""}">
      <label class="label" for="email">Correu</label>
      <input
        class="input"
        type="email"
        name="email"
        id="email"
        value="${email}"
        autocomplete="username"
        required
        ${email === "" ? raw("autofocus") : ""}
        ${mail.state}
        ${mail.described}
      />
      ${mail.help}
    </div>
    <div class="field${secret.state ? " is-invalid" : ""}">
      <label class="label" for="password">Contrasenya</label>
      <span class="input-affix">
        <input
          type="password"
          name="password"
          id="password"
          autocomplete="current-password"
          required
          ${email === "" ? "" : raw("autofocus")}
          ${secret.state}
          ${secret.described}
        />
        <button
          type="button"
          class="btn btn-ghost"
          aria-controls="password"
          aria-label="Mostra la contrasenya"
          onclick="var c=document.getElementById('password'),v=c.type==='password';c.type=v?'text':'password';this.textContent=v?'Amaga':'Mostra';this.setAttribute('aria-label',(v?'Amaga':'Mostra')+' la contrasenya')"
        >
          Mostra
        </button>
      </span>
      ${secret.help}
    </div>

    <button type="submit" class="btn btn-primary btn-block btn-lg">Entra</button>
  </form>` as Html;
}

export interface PasswordFormProps {
  errors?: FieldErrors | undefined;
  done?: boolean;
}

/**
 * Password change form. This one does go over HTMX: it stays on the same page
 * and is redrawn with the errors or with the confirmation.
 */
export function PasswordForm(props: PasswordFormProps): Html {
  const { errors, done = false } = props;

  return html`<form
    id="form-contrasenya"
    class="form"
    hx-post="/contrasenya"
    hx-target="#form-contrasenya"
    hx-swap="outerHTML"
  >
    ${
      done
        ? html`<p class="form-ok" role="status">
          La contrasenya s'ha canviat. Les altres sessions s'han tancat.
        </p>`
        : ""
    }
    ${FormError(errors)}
    ${Field({
      name: "current_password",
      tag: "Contrasenya actual",
      type: "password",
      errors,
      required: true,
      autocomplete: "current-password",
    })}
    ${Field({
      name: "new_password",
      tag: "Contrasenya nova",
      type: "password",
      errors,
      required: true,
      autocomplete: "new-password",
      help: "Com a mínim 10 caràcters.",
    })}
    ${Field({
      name: "confirm_password",
      tag: "Repeteix la contrasenya nova",
      type: "password",
      errors,
      required: true,
      autocomplete: "new-password",
    })}

    ${Button({ label: "Canvia la contrasenya", type: "submit", variant: "primary" })}
  </form>` as Html;
}
