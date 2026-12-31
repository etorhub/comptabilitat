/**
 * Inici: every espai the person can open, and what waits in them.
 */

import { html } from "hono/html";

import { Icon, safeColor, type IconName } from "../../components/ui.ts";
import { balance, dayHeader, greeting, onDay, shortDate } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import type { EspaiOverview, PendingAlert } from "../../services/overview.ts";

export interface HomePageProps {
  personName: string;
  today: string;
  /** Only the espais this person can open. */
  espais: (EspaiOverview & { canReview: boolean })[];
}

/** An espai's card: how much it holds and whether it needs anything. */
function EspaiCard(espai: EspaiOverview): Html {
  return html`<a class="inici-espai" href="/e/${espai.code}">
    <span class="inici-espai-nom">
      <span class="dot dot-lg" style="background:${safeColor(espai.color) ?? ""}"></span>
      ${espai.name}
    </span>
    <span class="t-kpi-sm">${balance(espai.balance)}</span>
    <span class="inici-espai-estat">
      ${
        espai.toReview === 0
          ? html`<span class="pill pill-ok">${Icon("check")}Tot revisat</span>`
          : html`<span class="pill pill-info"
            >${Icon("inbox")}${String(espai.toReview)} per revisar</span
          >`
      }
      ${
        espai.riskDay === null
          ? ""
          : html`<span class="pill pill-neg"
            >${Icon("alert")}Risc ${shortDate(espai.riskDay)}</span
          >`
      }
    </span>
  </a>` as Html;
}

interface Todo {
  icon: IconName;
  tone: "info" | "warn" | "neg";
  title: string;
  detail: string;
  href: string;
  action: string;
}

function alertTodo(code: string, alert: PendingAlert): Todo {
  const base = { href: `/e/${code}/avisos`, action: "Mira", detail: "" };
  if (alert.type === "projected_overdraft") {
    return {
      ...base,
      icon: "alert",
      tone: "neg",
      title: alert.day ? `Possible descobert ${onDay(alert.day)}` : alert.title,
      detail: alert.amount ? `baixaria a ${balance(alert.amount)}` : "",
    };
  }
  if (alert.type === "recurring_missing") {
    return {
      ...base,
      icon: "clock",
      tone: "warn",
      title: alert.count === 1 ? alert.title : `${alert.count} rebuts no han arribat`,
      detail: alert.day ? `des ${onDay(alert.day, "del")}` : "",
    };
  }
  return {
    ...base,
    icon: "bell",
    tone: "warn",
    title: alert.count === 1 ? alert.title : `${alert.title}, i ${alert.count - 1} més`,
  };
}

function todosOf(espai: HomePageProps["espais"][number]): Todo[] {
  const review: Todo = {
    icon: "inbox",
    tone: "info",
    title: `${espai.toReview} ${espai.toReview === 1 ? "moviment" : "moviments"} per revisar`,
    detail:
      espai.reviewMerchants === 0
        ? ""
        : `${espai.reviewMerchants} ${espai.reviewMerchants === 1 ? "comerç" : "comerços"}`,
    href: `/e/${espai.code}/moviments?vista=revisar`,
    action: "Revisa",
  };
  return [
    ...(espai.toReview > 0 && espai.canReview ? [review] : []),
    ...espai.alerts.map((alert) => alertTodo(espai.code, alert)),
  ];
}

function PendingEverywhere(espais: HomePageProps["espais"]): Html {
  const items = espais.flatMap((espai) => todosOf(espai).map((todo) => ({ espai, todo })));

  return html`<section class="card inici-tot-pendent">
    <div class="card-head">
      <h2 class="t-h2">Pendent</h2>
      <span class="t-caption">a tots els espais</span>
    </div>
    ${
      items.length === 0
        ? html`<p class="card-pad t-caption">No hi ha res pendent.</p>`
        : html`<ul class="inici-llista">
          ${items.map(
            ({ espai, todo }) => html`<li class="li">
              <span class="sev sev-${todo.tone}">${Icon(todo.icon)}</span>
              <div class="m-body">
                <span class="inici-pendent">${todo.title}</span>
                <span class="m-meta">
                  <span class="dot" style="background:${safeColor(espai.color) ?? ""}"></span>
                  ${espai.name}${todo.detail ? ` · ${todo.detail}` : ""}
                </span>
              </div>
              <a
                class="btn btn-sm"
                href="${todo.href}"
                aria-label="${todo.action}: ${todo.title}, ${espai.name}"
                ><span class="nomes-gran">${todo.action}</span
                ><span class="nomes-mobil">${Icon("chev-right", "sm")}</span></a
              >
            </li>`,
          )}
        </ul>`
    }
  </section>` as Html;
}

export function HomePage({ personName, today, espais }: HomePageProps): Html {
  const firstName = personName.trim().split(/\s+/)[0] ?? "";

  return html`
    <div class="page-head">
      <div class="inici-salutacio">
        <span class="t-small t-muted">${dayHeader(today)}</span>
        <h1 class="page-title is-inner">
          ${greeting()}${firstName ? `, ${firstName}` : ""}
        </h1>
      </div>
    </div>

    <section class="inici-espais" aria-label="Els teus espais">
      ${espais.map(EspaiCard)}
    </section>

    ${PendingEverywhere(espais)}
  ` as Html;
}

export function NoEspaisPage({ isAdmin }: { isAdmin: boolean }): Html {
  return html`
    <header class="capçalera"><h1>Encara no tens cap espai</h1></header>
    <p class="text-suau">
      Els espais es concedeixen un per un. Ser administrador de la instal·lació no en dona cap:
      ${
        isAdmin
          ? html`pots crear-ne un o donar-te accés des de <a href="/administracio">Accés</a>.`
          : html`demana-ho a qui administri la instal·lació.`
      }
    </p>
  ` as Html;
}
