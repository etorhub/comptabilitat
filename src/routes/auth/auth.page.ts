/**
 * Sign-in and password change pages.
 */

import { html } from "hono/html";
import type { Html } from "../../lib/html.ts";
import type { ThemeChoice } from "../../db/schema/enums.ts";

import { MARK } from "../../components/layout.ts";
import { Shell } from "../../components/shell.ts";
import { LoginForm, type LoginFormProps } from "./auth.fragment.ts";

export function LoginPage(props: LoginFormProps & { theme?: ThemeChoice }): Html {
  return Shell({
    theme: props.theme ?? "system",
    title: "Entra",
    bare: true,
    children: html`<main class="entrada">
      <div class="entrada-cos">
        <div class="entrada-marca">
          <span class="brand-mark">${MARK}</span>
          <h1 class="t-h1">Comptabilitat</h1>
        </div>
        <div class="card">${LoginForm(props)}</div>
        <p class="entrada-ajuda t-small t-2">
          Has oblidat la contrasenya? Demana'n una de nova a qui administra la
          instal·lació.
        </p>
      </div>
    </main>`,
  });
}

export interface PasswordPageProps {
  children: unknown;
}

export function PasswordPage(props: PasswordPageProps): Html {
  return html`
    <header class="capçalera">
      <h1>La teva contrasenya</h1>
      <p class="text-suau">
        Canviar-la tanca la resta de sessions obertes, aquí i a qualsevol altre
        aparell.
      </p>
    </header>
    <section class="superficie targeta">${props.children}</section>
  ` as Html;
}
