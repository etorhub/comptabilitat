/**
 * Design-system markup.
 *
 * These functions return strings (`hono/html`), the same as every other
 * template. The class names are the ones in `docs/design/css/components.css`.
 * State is a class (`is-active`, `is-suggested`), so a fragment swapped in by
 * htmx keeps its look.
 *
 * Icon-only buttons require an accessible name: the icon is hidden from the
 * accessibility tree.
 */

import { html, raw } from "hono/html";

import { amountClass, balance, estimate, money } from "../lib/format.ts";
import type { Html } from "../lib/html.ts";
import { money as decimal, type Decimal, type MoneyString } from "../lib/money.ts";

export const ICONS = [
  "alert",
  "arrow-right",
  "bank",
  "bars",
  "bell",
  "bolt",
  "bulb",
  "calendar",
  "card",
  "check",
  "chev-down",
  "chev-left",
  "chev-right",
  "clock",
  "download",
  "drop",
  "edit",
  "eye-off",
  "filter",
  "flame",
  "grid",
  "home",
  "inbox",
  "info",
  "keyboard",
  "list",
  "logout",
  "menu",
  "more",
  "note",
  "play",
  "plus",
  "refresh",
  "repeat",
  "search",
  "shield",
  "sliders",
  "split",
  "tag",
  "transfer",
  "trash",
  "trend",
  "users",
  "wallet",
  "x",
] as const;

export type IconName = (typeof ICONS)[number];
export type IconSize = "xs" | "sm" | "lg" | "xl";

type AmountValue = MoneyString | Decimal | number | null | undefined;

/** A CSS colour we are willing to put in a `style` attribute. */
export function safeColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^var\(--[a-z0-9-]+\)$/.test(value)) return value;
  if (/^#[0-9a-fA-F]{3}$/.test(value) || /^#[0-9a-fA-F]{6}$/.test(value)) return value;
  return undefined;
}

export function Icon(name: IconName, size?: IconSize): Html {
  const sized = size === undefined ? "" : ` ic-${size}`;
  return html`<span class="ic${sized} ic-${name}" aria-hidden="true"></span>` as Html;
}

export interface ButtonProps {
  /** Visible label. Omit it only for an icon button, which then needs `ariaLabel`. */
  label?: string;
  icon?: IconName;
  iconSize?: IconSize;
  variant?: "primary" | "danger" | "ghost";
  size?: "sm" | "lg" | "xl";
  block?: boolean;
  type?: "button" | "submit";
  href?: string;
  ariaLabel?: string;
  disabled?: boolean;
  /** Extra attributes (htmx, for instance). Already-escaped markup. */
  attributes?: Html | "";
}

export function Button(props: ButtonProps): Html {
  const iconOnly =
    props.icon !== undefined && (props.label === undefined || props.label === "");
  if (iconOnly && (props.ariaLabel === undefined || props.ariaLabel === "")) {
    throw new Error("An icon-only button needs an ariaLabel");
  }

  const variant =
    props.variant === "primary"
      ? " btn-primary"
      : props.variant === "danger"
        ? " btn-danger"
        : props.variant === "ghost"
          ? " btn-ghost"
          : "";
  const size = props.size === undefined ? "" : ` btn-${props.size}`;
  const cls = `btn${variant}${size}${iconOnly ? " btn-icon" : ""}${props.block ? " btn-block" : ""}`;
  const inner = html`${props.icon ? Icon(props.icon, props.iconSize ?? "sm") : ""}${props.label ?? ""}`;
  const aria = props.ariaLabel === undefined ? "" : html` aria-label="${props.ariaLabel}"`;
  const extra = props.attributes ?? "";

  if (props.href !== undefined) {
    return html`<a class="${cls}" href="${props.href}"${aria}${extra}>${inner}</a>` as Html;
  }

  return html`<button
    type="${props.type ?? "button"}"
    class="${cls}"
    ${aria}
    ${props.disabled ? raw("disabled") : ""}
    ${extra}
  >
    ${inner}
  </button>` as Html;
}

export interface FieldProps {
  label: string;
  name: string;
  type?: string;
  value?: string | number | null | undefined;
  help?: string;
  error?: string;
  required?: boolean;
  autocomplete?: string;
  autofocus?: boolean;
  maxlength?: number;
  step?: string;
  placeholder?: string;
  /** Defaults to `name`. Give one when the same field is drawn more than once. */
  id?: string;
}

/**
 * A labelled text field.
 *
 * The label is a `<label for>` (not a wrapping label) so the error, which
 * sits outside the control, stays associated through `aria-describedby`.
 */
export function Field(props: FieldProps): Html {
  const id = props.id ?? props.name;
  const errorId = `${id}-error`;
  const helpId = `${id}-ajuda`;
  const described = [props.error ? errorId : null, props.help ? helpId : null]
    .filter(Boolean)
    .join(" ");

  return html`<div class="field${props.error ? " is-invalid" : ""}">
    <label class="label" for="${id}">
      ${props.label}${props.required ? html`<abbr title="obligatori"> *</abbr>` : ""}
    </label>
    <input
      class="input"
      type="${props.type ?? "text"}"
      name="${props.name}"
      id="${id}"
      value="${props.value ?? ""}"
      ${props.required ? raw("required") : ""}
      ${props.autofocus ? raw("autofocus") : ""}
      ${props.autocomplete ? html`autocomplete="${props.autocomplete}"` : ""}
      ${props.maxlength === undefined ? "" : html`maxlength="${String(props.maxlength)}"`}
      ${props.step === undefined ? "" : html`step="${props.step}"`}
      ${props.placeholder === undefined ? "" : html`placeholder="${props.placeholder}"`}
      ${props.error ? raw('aria-invalid="true"') : ""}
      ${described ? html`aria-describedby="${described}"` : ""}
    />
    ${props.help ? html`<p class="help" id="${helpId}">${props.help}</p>` : ""}
    ${props.error ? html`<p class="help is-invalid" id="${errorId}" role="alert">${props.error}</p>` : ""}
  </div>` as Html;
}

export function PageHead(props: {
  title: string | Html;
  sub?: unknown;
  actions?: unknown;
  /** Says more than the section does, so it stays on a phone under the bar. */
  inner?: boolean;
}): Html {
  return html`<div class="page-head">
    <div>
      <h1 class="page-title${props.inner ? " is-inner" : ""}">${props.title}</h1>
      ${props.sub ? html`<p class="page-sub">${props.sub}</p>` : ""}
    </div>
    ${props.actions ? html`<div class="toolbar">${props.actions}</div>` : ""}
  </div>` as Html;
}

export interface TabItem {
  href: string;
  label: string;
  count?: number | string;
  active?: boolean;
}

/** URL-backed tabs. The current one is a link with `aria-current="page"`. */
export function Tabs(items: TabItem[]): Html {
  return html`<div class="tabs">
    ${items.map(
      (item) => html`<a
        class="tab${item.active ? " is-active" : ""}"
        href="${item.href}"
        ${item.active ? raw('aria-current="page"') : ""}
      >
        ${item.label}${
          item.count === undefined
            ? ""
            : html` <span class="count">${String(item.count)}</span>`
        }
      </a>`,
    )}
  </div>` as Html;
}

export interface SegmentItem {
  href: string;
  label: string;
  active?: boolean;
}

export function Segmented(items: SegmentItem[]): Html {
  return html`<div class="seg">
    ${items.map(
      (item) => html`<a class="${item.active ? "is-active" : ""}" href="${item.href}"
        ${item.active ? raw('aria-current="page"') : ""}
        >${item.label}</a
      >`,
    )}
  </div>` as Html;
}

export function CategoryChip(props: {
  name: string;
  parent?: string;
  /** A `var(--cat-*)` token or a `#rrggbb` colour. Anything else is dropped. */
  dot?: string;
  state?: "empty" | "suggested" | "picked";
  icon?: IconName;
}): Html {
  const state = props.state === undefined ? "" : ` is-${props.state}`;
  const color = safeColor(props.dot);
  return html`<span class="cat${state}">
    ${props.icon ? Icon(props.icon, "xs") : ""}
    ${color ? html`<span class="dot" style="background:${raw(color)}"></span>` : ""}
    ${props.parent ? html`<span class="parent">${props.parent} ›</span>` : ""}${props.name}
  </span>` as Html;
}

export function Badge(label: string, icon?: IconName): Html {
  return html`<span class="badge">${icon ? Icon(icon) : ""}${label}</span>` as Html;
}

export function StatusPill(props: {
  tone: "ok" | "warn" | "neg" | "info" | "neutral";
  label: string;
  icon?: IconName;
}): Html {
  return html`<span class="pill pill-${props.tone}">
    ${props.icon ? Icon(props.icon, "xs") : ""}${props.label}
  </span>` as Html;
}

export function FilterChip(props: {
  label: string;
  icon?: IconName;
  set?: boolean;
  href?: string;
}): Html {
  const cls = `filter${props.set ? " is-set" : ""}`;
  const inner = html`${props.icon ? Icon(props.icon) : ""}${props.label}${Icon("chev-down")}`;
  if (props.href !== undefined) {
    return html`<a class="${cls}" href="${props.href}">${inner}</a>` as Html;
  }
  return html`<span class="${cls}">${inner}</span>` as Html;
}

export function Amount(
  value: AmountValue,
  kind: "signed" | "balance" | "estimate" = "signed",
): Html {
  const n = decimal(value).toNumber();
  const text =
    kind === "estimate" ? estimate(value) : kind === "balance" ? balance(value) : money(value);
  const cls =
    kind === "signed" ? amountClass(n) : kind === "balance" && n === 0 ? "amt zero" : "amt";
  return html`<span class="${cls} num">${text}</span>` as Html;
}

export function Kpi(props: { label: string; value: unknown; sub?: unknown }): Html {
  return html`<div class="kpi">
    <span class="kpi-label">${props.label}</span>
    <span class="t-kpi">${props.value}</span>
    ${props.sub ? html`<span class="kpi-sub">${props.sub}</span>` : ""}
  </div>` as Html;
}

export function Notice(props: { children: unknown; tone?: "info"; icon?: IconName }): Html {
  const tone = props.tone === "info" ? " is-info" : "";
  return html`<div class="notice${tone}" role="note">
    ${props.icon ? Icon(props.icon) : ""}${props.children}
  </div>` as Html;
}

/** The visual toast. The out-of-band `#toast` swap stays in `lib/http.ts`. */
export function Toast(props: { message: string }): Html {
  return html`<div class="toast" role="status">
    <span>${props.message}</span>
    <button type="button" class="btn btn-sm" aria-label="Tanca l'avís" onclick="this.closest('#toast').replaceChildren()">
      ${Icon("x", "sm")}
    </button>
  </div>` as Html;
}

export function BulkBar(props: { label: unknown; children: unknown }): Html {
  return html`<div class="bulkbar" role="region" aria-label="Accions de la selecció">
    <span>${props.label}</span>
    ${props.children}
  </div>` as Html;
}

export function EmptyState(props: { title: string; body?: string }): Html {
  return html`<div class="empty">
    <p class="t-h3">${props.title}</p>
    ${props.body ? html`<p class="page-sub">${props.body}</p>` : ""}
  </div>` as Html;
}

export function TableWrap(props: { label: string; children: unknown }): Html {
  return html`<div class="tbl-wrap" tabindex="0" role="region" aria-label="${props.label}">
    ${props.children}
  </div>` as Html;
}

export function DayHead(props: { label: string; amount?: unknown }): Html {
  return html`<div class="day-head"><span>${props.label}</span>${props.amount ?? ""}</div>` as Html;
}

export function initialOf(name: string): string {
  const letter = name.trim().charAt(0);
  return letter === "" ? "?" : letter.toLocaleUpperCase("ca");
}

export function Merchant(props: { title: string; meta?: unknown; initial?: string }): Html {
  return html`<div class="m">
    <span class="av">${props.initial ?? initialOf(props.title)}</span>
    <div class="m-body">
      <span class="m-name">${props.title}</span>
      ${props.meta ? html`<span class="m-meta">${props.meta}</span>` : ""}
    </div>
  </div>` as Html;
}

export function TransactionRow(props: {
  title: string;
  meta?: unknown;
  category?: unknown;
  amount: unknown;
  leading?: unknown;
  selected?: boolean;
  attributes?: Html | "";
}): Html {
  return html`<tr ${props.selected ? raw('class="is-selected"') : ""} ${props.attributes ?? ""}>
    ${props.leading ? html`<td>${props.leading}</td>` : ""}
    <td>${Merchant({ title: props.title, meta: props.meta })}</td>
    ${props.category ? html`<td>${props.category}</td>` : ""}
    <td class="r">${props.amount}</td>
  </tr>` as Html;
}

export function ReviewRow(props: {
  title: string;
  meta?: unknown;
  caption?: string;
  actions?: unknown;
  amount?: unknown;
  focus?: boolean;
  id?: string;
}): Html {
  return html`<div
    class="review-row${props.focus ? " is-focus" : ""}"
    ${props.id === undefined ? "" : html`id="${props.id}"`}
  >
    <span class="av">${initialOf(props.title)}</span>
    <div class="m-body">
      <span class="m-name">${props.title}</span>
      ${props.meta ? html`<span class="m-meta">${props.meta}</span>` : ""}
      ${props.caption ? html`<span class="t-caption">${props.caption}</span>` : ""}
    </div>
    ${props.actions ?? ""}
    ${props.amount ?? ""}
  </div>` as Html;
}
