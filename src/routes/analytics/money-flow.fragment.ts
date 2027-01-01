/**
 * «D'on venen i on van els diners»: the drawing, and what the open way out is
 * made of. Informes draws it for a period, and the Resum of an espai for
 * expenses for an average month.
 */

import { html } from "hono/html";

import { Amount, Icon } from "../../components/ui.ts";
import {
  Flow,
  foldNodes,
  incomeGreen,
  type FlowLink,
  type FlowNode,
  type FlowProps,
} from "../../components/flow.ts";
import { categoryColor } from "../../lib/category-color.ts";
import { balance } from "../../lib/format.ts";
import type { Html } from "../../lib/html.ts";
import {
  money,
  toChartNumber,
  toMoneyString,
  ZERO,
  type MoneyString,
} from "../../lib/money.ts";
import { MOST_TAGS, tagKey, type MoneyFlow, type Outlet } from "../../services/money-flow.ts";
import type { FlowChoice } from "./analytics.schema.ts";

const MOST_CATEGORIES = 7;
const MOST_INCOMES = 5;
const MOST_CONCEPTS = 10;
const MOST_TAGS_OFFERED = 8;
const FOLDED = "altres";

/** The query string of a page and of its fragment, for a choice. */
export type FlowAddress = (choice: FlowChoice) => Pick<FlowLink, "page" | "fragment">;

export const inWholeEuros = (amount: string) => money(amount).abs().gte(1);

const count = (movements: number) =>
  movements === 1 ? "1 moviment" : `${String(movements)} moviments`;

/** The categories that share the line «Altres categories». */
function folded(outlets: Outlet[]): Outlet[] {
  const categories = outlets.filter(({ kind }) => kind === "category");
  return categories.length > MOST_CATEGORIES ? categories.slice(MOST_CATEGORIES - 1) : [];
}

/** What is open: what the address asks for while it is there, or the largest. */
function openKey(outlets: Outlet[], asked: string | null): string | null {
  const isThere =
    outlets.some(({ key }) => key === asked) ||
    (asked === FOLDED && folded(outlets).length > 0);
  return isThere ? asked : (outlets[0]?.key ?? null);
}

function outletColor({ kind, color }: Outlet, tagIndex: number): string {
  if (kind === "espai") return "var(--ink-3)";
  if (kind === "category") return categoryColor(color);
  return `color-mix(in srgb, var(--chart-tag) ${String(100 - Math.max(0, tagIndex) * 30)}%, var(--surface))`;
}

const colorIn = (outlets: Outlet[], one: Outlet) =>
  outletColor(one, outlets.filter(({ kind }) => kind === "tag").indexOf(one));

const nameOf = ({ kind, name }: Outlet) => (kind === "tag" ? `#${name}` : name);

interface ChosenFlow {
  outlets: Outlet[];
  choice: FlowChoice;
  address: FlowAddress;
}

/** The right side, with the smallest categories together. */
export function outletNodes({ outlets, choice, address }: ChosenFlow): FlowNode[] {
  const open = openKey(outlets, choice.outlet);
  const link = (key: string, isOpen: boolean): FlowLink => ({
    key: key.replaceAll(/[^\p{L}\p{N}]+/gu, "-"),
    ...address({ ...choice, outlet: key }),
    isOpen,
  });
  const nodes = (kinds: Outlet["kind"][]) =>
    outlets
      .filter(({ kind }) => kinds.includes(kind))
      .map((one) => ({
        name: nameOf(one),
        amount: toChartNumber(one.amount),
        color: colorIn(outlets, one),
        link: link(one.key, one.key === open),
      }));
  const isInside = open === FOLDED || folded(outlets).some(({ key }) => key === open);
  return [
    ...foldNodes(nodes(["category"]), MOST_CATEGORIES, {
      name: "Altres categories",
      color: "var(--cat-altres)",
      link: link(FOLDED, isInside),
    }),
    ...nodes(["tag", "espai"]),
  ];
}

interface DetailLine {
  name: string;
  note: string;
  amount: MoneyString;
  link?: Pick<FlowLink, "page" | "fragment">;
}

function Line({ name, note, amount, link }: DetailLine, largest: MoneyString, color: string) {
  const width = money(largest).isZero()
    ? 0
    : money(amount).dividedBy(money(largest)).times(100).toNumber();
  return html`<li>
    <span class="m-body">
      <span class="m-name"
        >${link ? html`<a href="${link.page}" hx-get="${link.fragment}">${name}</a>` : name}</span
      >
      <span class="t-caption">${note}</span>
    </span>
    <span class="amt">${balance(amount)}</span>
    <span class="bar" aria-hidden="true"
      ><span style="width:${width.toFixed(0)}%;background:${color}"></span
    ></span>
  </li>`;
}

export interface FlowDetailProps extends ChosenFlow {
  /** After the count of movements: how the amount is to be read. */
  unit?: string;
  /** The list these movements are in. Null when no list is the same. */
  movements: (outlet: Outlet) => string | null;
}

/** What the open way out is made of. */
export function FlowDetail(props: FlowDetailProps): Html | "" {
  const { outlets, choice, address, unit, movements } = props;
  const key = openKey(outlets, choice.outlet);
  if (key === null) return "";

  const inside = key === FOLDED ? folded(outlets) : null;
  const one = outlets.find((outlet) => outlet.key === key);
  const color = one ? colorIn(outlets, one) : "var(--cat-altres)";
  const amount = one
    ? one.amount
    : toMoneyString((inside ?? []).reduce((all, each) => all.plus(each.amount), ZERO));
  const moved = one?.movements ?? (inside ?? []).reduce((all, each) => all + each.movements, 0);

  const shown = (one?.concepts ?? []).slice(0, MOST_CONCEPTS);
  const rest = (one?.concepts ?? []).slice(MOST_CONCEPTS);
  const lines: DetailLine[] = inside
    ? inside.map((each) => ({
        name: each.name,
        note: count(each.movements),
        amount: each.amount,
        link: address({ ...choice, outlet: each.key }),
      }))
    : shown.map((concept) => ({
        name: concept.name,
        note: [concept.filedIn, count(concept.movements)].filter(Boolean).join(" · "),
        amount: concept.amount,
      }));
  const list = one ? movements(one) : null;
  const tags = outlets.filter(({ kind }) => kind === "tag").map(nameOf);

  return html`<aside class="flux-detall" aria-label="${one ? nameOf(one) : "Altres categories"}">
    <h3 class="t-h2">
      <span class="dot dot-lg" style="background:${color}"></span>${one ? nameOf(one) : "Altres categories"}
    </h3>
    <p class="t-kpi-sm">${balance(amount)}</p>
    <p class="t-small t-2">${[count(moved), unit].filter(Boolean).join(" · ")}</p>
    <ul>
      ${lines.map((line) => Line(line, lines[0]?.amount ?? "0", color))}
    </ul>
    ${
      rest.length === 0
        ? ""
        : html`<p class="t-caption">
            I ${rest.length === 1 ? "1 concepte més" : `${String(rest.length)} conceptes més`}:
            <span class="num"
              >${balance(toMoneyString(rest.reduce((all, each) => all.plus(each.amount), ZERO)))}</span
            >
          </p>`
    }
    ${
      list === null
        ? ""
        : html`<a class="btn btn-sm" href="${list}"
              >Veure'ls a Moviments${Icon("arrow-right", "sm")}</a
            >
            ${
              one?.kind === "category" && tags.length > 0
                ? html`<p class="t-caption">
                    Allà també hi surten els que aquí compten a ${tags.join(", ")}.
                  </p>`
                : ""
            }`
    }
  </aside>` as Html;
}

/** The tags that can have a way out of their own. Choosing one opens it. */
function TagPicker({ flow, choice, address }: MoneyFlowProps): Html | "" {
  const { tags } = flow;
  if (tags.length === 0) return "";
  const chosen = tags.filter(({ isChosen }) => isChosen).map(({ name }) => name);
  // In the order they were chosen, which decides who keeps a shared movement.
  const order = choice.tags.filter((tag) =>
    chosen.some((name) => tagKey(name) === tagKey(tag)),
  );
  const isFull = chosen.length >= MOST_TAGS;

  const Chip = ({ name, amount, isChosen }: MoneyFlow["tags"][number]) => {
    const text = html`#${name} <span class="num">${balance(amount)}</span>`;
    if (isFull && !isChosen) return html`<span class="flux-etiqueta">${text}</span>`;
    const key = tagKey(name);
    const to = address(
      isChosen
        ? {
            outlet: choice.outlet === key ? null : choice.outlet,
            tags: order.filter((tag) => tagKey(tag) !== key),
          }
        : { outlet: key, tags: [...order, name] },
    );
    return html`<a
      id="separa-${key.replaceAll(/[^\p{L}\p{N}]+/gu, "-")}"
      class="flux-etiqueta${isChosen ? " is-set" : ""}"
      href="${to.page}"
      hx-get="${to.fragment}"
      role="button"
      aria-pressed="${isChosen ? "true" : "false"}"
      >${text}</a
    >`;
  };
  const isOffered = ({ isChosen }: MoneyFlow["tags"][number], index: number) =>
    isChosen || index < MOST_TAGS_OFFERED;
  const others = tags.filter((tag, index) => !isOffered(tag, index));

  return html`<div class="flux-etiquetes" role="group" aria-label="Separa una etiqueta">
    <span class="t-small t-2">Separa una etiqueta</span>
    ${tags.filter(isOffered).map(Chip)}
    ${
      others.length === 0
        ? ""
        : html`<details>
            <summary class="t-small">${String(others.length)} més</summary>
            <div class="flux-etiquetes-resta">${others.map(Chip)}</div>
          </details>`
    }
    ${isFull ? html`<span class="t-caption">Com a molt ${String(MOST_TAGS)} alhora.</span>` : ""}
  </div>` as Html;
}

/** Both sides of a period, with what came out of the balance or stayed in it. */
export function periodFlow(
  flow: MoneyFlow,
  chosen: ChosenFlow,
): Pick<FlowProps, "from" | "to" | "amount"> {
  const from: FlowNode[] = foldNodes(
    flow.income.map(({ name, amount }, index) => ({
      name,
      amount: toChartNumber(amount),
      color: incomeGreen(index),
    })),
    MOST_INCOMES,
    { name: "Altres ingressos", color: incomeGreen(MOST_INCOMES) },
  );
  const to = outletNodes(chosen);
  const income = flow.income.reduce((all, one) => all.plus(one.amount), ZERO);
  const isShort = money(flow.left).isNegative();

  if (inWholeEuros(flow.left)) {
    const amount = toChartNumber(money(flow.left).abs());
    if (isShort) {
      from.push({ name: "Surt del saldo", amount, color: "var(--neg)", isRemainder: true });
    } else {
      to.push({ name: "Queda al compte", amount, color: "var(--pos)", isRemainder: true });
    }
  }
  return { from, to, amount: toMoneyString(isShort ? income.minus(flow.left) : income) };
}

export interface MoneyFlowProps {
  /** The espai's own name. */
  name: string;
  flow: MoneyFlow;
  choice: FlowChoice;
  address: FlowAddress;
  months: number;
  movements: FlowDetailProps["movements"];
  /** The id of the piece a click swaps. */
  target: string;
}

export function MoneyFlowCard(props: MoneyFlowProps): Html | "" {
  const { name, flow, choice, address, months, movements, target } = props;
  if (flow.income.length === 0 && flow.outlets.length === 0) return "";
  const chosen = { outlets: flow.outlets, choice, address };
  const open = flow.outlets.find(({ key }) => key === openKey(flow.outlets, choice.outlet));
  const unit =
    months > 1 && open?.kind !== "tag" && open
      ? `${balance(money(open.amount).dividedBy(months))} al mes`
      : undefined;

  return html`<section class="card flux-targeta" hx-target="${target}" hx-swap="outerHTML">
    <div class="card-head"><h2 class="t-h2">D'on venen i on van els diners</h2></div>
    ${TagPicker(props)}
    <div class="flux-cos">
      <div class="flux-dibuix">
        ${Flow({ ...periodFlow(flow, chosen), through: name })}
        ${
          money(flow.betweenEspais).isZero()
            ? ""
            : html`<p class="t-caption">
                L'Estalvi de dalt no compta els diners que van a altres espais o en venen:
                ${Amount(flow.betweenEspais)}.
              </p>`
        }
      </div>
      ${FlowDetail({ ...chosen, unit, movements })}
    </div>
  </section>` as Html;
}
