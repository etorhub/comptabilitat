/**
 * Transaction fragments.
 *
 * No template here ever touches a raw row: they only receive `TransactionView`,
 * which has already been through the masking. See `services/transactions.ts`.
 */

import { html, raw } from "hono/html";

import { Checkbox, Select } from "../../components/form.ts";
import {
  Amount,
  Badge,
  BulkBar,
  CategoryChip,
  EmptyState,
  Icon,
  Merchant,
  initialOf,
  safeColor,
  type IconName,
} from "../../components/ui.ts";
import { categoryColor } from "../../lib/category-color.ts";
import { balance, dayHeader } from "../../lib/format.ts";
import { money as decimal } from "../../lib/money.ts";
import type { CategorySource } from "../../db/schema/index.ts";
import { Spinner, Pagination } from "../../components/views.ts";
import type { Html } from "../../lib/html.ts";
import { monthName, recentDay, shortDate } from "../../lib/format.ts";
import { addDays, addMonths, daysBetween, todayLocal } from "../../lib/time.ts";
import { oobAttributes, oobWrapper } from "../../lib/oob.ts";
import type { CoverLine, Covers } from "../../services/covers.ts";
import type { CategoryGroup } from "../../services/categories.ts";
import {
  alsoLabel,
  leavesOf,
  progressLabel,
  progressPercent,
  reviewAnswer,
  reviewDateSpan,
  willApply,
  willApplyAlso,
  type CatalogCategory,
  type ReviewGroup,
} from "../../services/review-group.ts";
import type {
  MerchantRule,
  TransactionView,
  TransferList,
  TransferPair,
  TransactionsPage,
} from "../../services/transactions.ts";
import {
  OPERATION_TYPE_LABELS,
  periodStart,
  transactionFiltersToQuery,
  type TransactionFilters,
} from "./transactions.schema.ts";

/** Where the category came from, in Catalan. */
const Origin: Record<CategorySource, { text: string; title: string }> = {
  none: { text: "sense classificar", title: "Encara no té categoria" },
  merchant: { text: "comerç", title: "De la memoria de comerços d'aquest espai" },
  rule: { text: "regla", title: "L'ha posat una regla" },
  llm: { text: "model", title: "Ho proposa el model local; cal confirmar-ho" },
  user: { text: "tu", title: "Ho has decidit tu. No ho canviara res." },
};

/** The card a movement was paid with: the last 4 digits, never more. */
function CardMeta({ last4 }: { last4: string }): Html {
  return html`<span
    class="acct"
    aria-label="Targeta acabada en ${last4}"
    title="Targeta acabada en ${last4}"
    >${Icon("card")}·${last4}</span
  >` as Html;
}

/** The bank's text, only when it says something the name does not. */
function bankText(transaction: TransactionView): string {
  const same =
    transaction.description.trim().toLocaleLowerCase("ca") ===
    transaction.title.trim().toLocaleLowerCase("ca");
  return same ? "" : transaction.description;
}

/** How much of an expense linked income pays for. Of anything else, zero. */
function coveredOf({ amount, counted }: TransactionView) {
  const isExpense = decimal(amount).isNegative();
  return isExpense ? decimal(counted).minus(decimal(amount)) : decimal("0");
}

/** System facts about a movement. Badges, so they do not look like the person's tags. */
function Flags({ code, transaction }: { code: string; transaction: TransactionView }): Html {
  return html`${
    transaction.transferGroupId
      ? Badge("Traspàs", "transfer")
      : transaction.operationType === "transferencia"
        ? Badge("Transferència", "transfer")
        : ""
  }${
    transaction.seriesId !== null
      ? html`<a
        class="badge"
        href="/e/${code}/previsio/recurrents"
        title="${transaction.seriesLabel ?? "Serie recurrent"}"
        >${Icon("repeat")}Recurrent</a
      >`
      : ""
  }${transaction.needsReview ? Badge("Per revisar") : ""}${
    transaction.status === "pending" ? Badge("Pendent") : ""
  }${
    transaction.reportingDate !== transaction.bookingDate
      ? Badge(`Compta el ${shortDate(transaction.reportingDate)}`, "calendar")
      : ""
  }${transaction.isExcluded ? Badge("Fora dels informes", "eye-off") : ""}${
    coveredOf(transaction).isZero()
      ? ""
      : Badge(
          coveredOf(transaction).gte(decimal(transaction.amount).abs())
            ? "Coberta"
            : `Coberta: ${balance(coveredOf(transaction).toFixed(2))}`,
          "check",
        )
  }` as Html;
}

export interface TableProps {
  code: string;
  page: TransactionsPage;
  groups: CategoryGroup[];
  filters: TransactionFilters;
  canEdit: boolean;
}

export interface ListProps {
  code: string;
  page: TransactionsPage;
  canEdit: boolean;
  /** False where the list has no bulk bar, and the CSS hides the checkboxes. */
  selectable?: boolean;
}

/** The rows, grouped by day. */
function MovementTable(props: ListProps & { label?: string }): Html {
  return html`<table class="tbl taula-moviments" aria-label="${props.label ?? "Moviments"}">
    <tbody>
      ${rowsByDay(props)}
    </tbody>
  </table>` as Html;
}

/** The rows as a card, grouped by day. Shared with the tag's own page. */
export function MovementList(props: ListProps): Html {
  return html`<section class="card moviments-llista">
    ${MovementTable(props)}
  </section>` as Html;
}

/** "Avui", "Ahir", then the whole date. */
function dayName(day: string, today: string): string {
  const ago = daysBetween(day, today);
  return ago === 0 || ago === 1 ? capitalized(recentDay(day, today)) : dayHeader(day);
}

/** One header per calendar day, with its total, then the rows of that day. */
function rowsByDay(props: ListProps): Html[] {
  const { code, page, canEdit, selectable = canEdit } = props;
  const rows: Html[] = [];
  const today = todayLocal();
  let last = "";
  for (const transaction of page.items) {
    if (transaction.bookingDate !== last) {
      last = transaction.bookingDate;
      const total = page.dayTotals[last];
      rows.push(
        html`<tr class="day">
          <th scope="colgroup" colspan="${selectable ? 3 : 2}">${dayName(last, today)}</th>
          <th class="r">${total === undefined ? "" : Amount(total)}</th>
        </tr>` as Html,
      );
    }
    rows.push(Row({ code, transaction, canEdit }));
  }
  return rows;
}

/** The count and the sum of everything the filters match, not only of this page. */
function Summary({ page, canEdit }: TableProps): Html {
  return html`<div class="moviments-resum">
    ${
      canEdit && page.items.length > 0
        ? html`<label class="check t-small">
          <input
            type="checkbox"
            data-tots
            onclick="document.querySelectorAll('#taula-moviments input[name=moviment]').forEach(function(c){c.checked=this.checked}.bind(this))"
          />
          Tria'ls tots
        </label>`
        : html`<span></span>`
    }
    <span class="t-small t-muted">
      <span class="num">${String(page.total)}</span> ${page.total === 1 ? "moviment" : "moviments"} ·
      ${Amount(page.totalAmount)}
    </span>
  </div>` as Html;
}

/**
 * "Mostra novembre": the period starts one month further back. It writes the
 * form's own `des` field, so every other filter comes along and the field
 * says what the list shows.
 */
function ShowEarlier({ earlier }: { earlier: string }): Html {
  const month = monthName(earlier);
  return html`<div class="moviments-abans">
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      data-des="${earlier.slice(0, 7)}-01"
      onclick="var d=document.querySelector('#filtres [name=des]');d.value=this.dataset.des;d.dispatchEvent(new Event('change',{bubbles:true}))"
    >
      Mostra ${month}${Icon("chev-down", "sm")}
    </button>
  </div>` as Html;
}

export function Table(props: TableProps): Html {
  const { code, page, groups, filters, canEdit } = props;

  // `taula-carregant` is not decoration: it is the hook that makes the bulk
  // bar's `hx-indicator` dim the rows while the request is in flight.
  return html`<div id="taula-moviments" class="taula-carregant">
    ${Summary(props)}
    ${
      page.items.length === 0
        ? EmptyState({ title: "Cap moviment encaixa amb aquests filtres." })
        : MovementList(props)
    }
    ${page.earlier ? ShowEarlier({ earlier: page.earlier }) : ""}
    ${
      page.total > page.limit ? Pagination({ page, steps: Steps({ code, filters, page }) }) : ""
    }
    ${canEdit && page.items.length > 0 ? SelectionBar({ code, groups, filters }) : ""}
  </div>` as Html;
}

/** "3 seleccionats · −42,00 €", drawn by the server so the sum is never a float. */
export function SelectionLabel({ count, total }: { count: number; total: string }): Html {
  return html`<strong class="num">${String(count)}</strong> ${
    count === 1 ? "seleccionat" : "seleccionats"
  } · ${Amount(total)}` as Html;
}

/**
 * The bulk selection bar.
 *
 * Only visible when some checkbox is ticked (`:has` in the CSS).
 *
 * The selection is the form's checkboxes and nothing else, so what gets
 * applied is always what is on screen.
 */
function SelectionBar({
  code,
  groups,
  filters,
}: {
  code: string;
  groups: CategoryGroup[];
  filters: TransactionFilters;
}): Html {
  // The filters go in the URL: without this, the response would return the
  // first unfiltered page and the address bar would say something else.
  const query = transactionFiltersToQuery(filters);
  return html`<div class="barra-bloc">
    ${BulkBar({
      label: html`<span
        id="seleccio"
        aria-live="polite"
        hx-get="/e/${code}/moviments/fragment/seleccio"
        hx-trigger="change from:#taula-moviments delay:50ms"
        hx-include="#taula-moviments input[name='moviment']:checked"
        hx-swap="innerHTML"
      ></span>`,
      children: html`${Select({
        name: "category_id",
        id: "bloc-categoria",
        tag: "Categoria",
        groups,
        empty: "— tria una categoria —",
      })}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          hx-post="/e/${code}/moviments/bloc${query}"
          hx-target="#taula-moviments"
          hx-swap="outerHTML"
          hx-include="#bloc-categoria, #taula-moviments input[name='moviment']:checked"
          hx-indicator="#taula-moviments, this"
          hx-disabled-elt="this"
        >
          ${Spinner()} Aplica-la
        </button>
        <div class="field">
          <label class="label" for="bloc-etiqueta">Etiqueta</label>
          <input
            class="input"
            type="text"
            name="etiqueta_bloc"
            id="bloc-etiqueta"
            list="etiquetes-espai"
            maxlength="40"
            autocomplete="off"
            placeholder="casament…"
          />
        </div>
        <button
          type="button"
          class="btn btn-sm"
          hx-post="/e/${code}/moviments/bloc/etiquetes${query}"
          hx-target="#taula-moviments"
          hx-swap="outerHTML"
          hx-include="#bloc-etiqueta, #taula-moviments input[name='moviment']:checked"
          hx-indicator="#taula-moviments"
        >
          Posa l'etiqueta
        </button>` as Html,
    })}
  </div>` as Html;
}

export function TagDatalist(tags: string[]): Html {
  if (tags.length === 0) return html`` as Html;
  return html`<datalist id="etiquetes-espai">
    ${tags.map((t) => html`<option value="${t}"></option>`)}
  </datalist>` as Html;
}

function Steps({
  code,
  filters,
  page,
}: {
  code: string;
  filters: TransactionFilters;
  page: TransactionsPage;
}): Html {
  const last = Math.max(0, Math.ceil(page.total / page.limit) - 1);
  const link = (p: number) => {
    const q = transactionFiltersToQuery({ ...filters, pagina: p });
    return `/e/${code}/moviments/fragment/taula${q}`;
  };

  return html`<span class="passos">
    <button
      type="button"
      class="boto boto-discret"
      ${filters.pagina <= 0 ? raw("disabled") : ""}
      hx-get="${link(filters.pagina - 1)}"
      hx-target="#taula-moviments"
      hx-swap="outerHTML"
    >
      Anterior
    </button>
    <button
      type="button"
      class="boto boto-discret"
      ${filters.pagina >= last ? raw("disabled") : ""}
      hx-get="${link(filters.pagina + 1)}"
      hx-target="#taula-moviments"
      hx-swap="outerHTML"
    >
      Següent
    </button>
  </span>` as Html;
}

export interface RowProps {
  code: string;
  transaction: TransactionView;
  canEdit: boolean;
}

function Chip(transaction: TransactionView): Html {
  return transaction.categoryName
    ? CategoryChip({
        name: transaction.categoryName,
        dot: categoryColor(transaction.categoryColor),
        ...(transaction.categorySource === "llm"
          ? ({ state: "suggested", icon: "bulb" } as const)
          : {}),
      })
    : CategoryChip({ name: "Sense categoria", state: "empty" });
}

/** What the category menu reads off the button that opens it. */
function menuAttributes(
  code: string,
  transaction: TransactionView,
  { remember }: { remember: boolean },
): Html {
  return html`data-obre-menu
    data-origen="moviment"
    data-codi="${code}"
    data-moviment="${String(transaction.id)}"
    data-comerc="${transaction.merchantName ?? ""}"
    data-categoria="${transaction.categoryId == null ? "" : String(transaction.categoryId)}"
    data-recorda="${remember ? "1" : "0"}"
    data-nota-si="S'aplica també als pendents sense categoria i als que arribin d'aquest comerç, dins d'aquest espai."
    data-nota-no="Sense marcar, només canvia aquest moviment."` as Html;
}

function CategoryCell({ code, transaction, canEdit }: RowProps): Html {
  if (!canEdit) return Chip(transaction);
  return html`<button
    type="button"
    class="menu-obre"
    title="${Origin[transaction.categorySource].title}"
    ${menuAttributes(code, transaction, { remember: false })}
  >
    ${Chip(transaction)}
  </button>` as Html;
}

export function Row({ code, transaction, canEdit }: RowProps): Html {
  const title = transaction.title;
  const secondary = bankText(transaction);

  return html`<tr
    id="moviment-${transaction.id}"
    class="${transaction.isExcluded ? "exclos" : ""}"
  >
    ${
      canEdit
        ? html`<td class="tria">
          <label class="tria-zona">
            <input
              type="checkbox"
              name="moviment"
              value="${transaction.id}"
              aria-label="Tria el moviment de ${title}"
            />
          </label>
        </td>`
        : ""
    }
    <td class="mv-qui">
      <div class="m">
        <span class="av">${initialOf(title)}</span>
        <div class="m-body">
          <button
            type="button"
            class="m-name m-obre"
            title="${transaction.descriptionHint ?? title}"
            hx-get="/e/${code}/moviments/${transaction.id}/fragment/detall"
            hx-target="#detall"
            hx-swap="innerHTML"
          >
            ${title}
          </button>
          <span class="m-meta">
            ${
              transaction.last4
                ? CardMeta({ last4: transaction.last4 })
                : (transaction.accountLabel ?? "")
            }
            ${Flags({ code, transaction })} ${transaction.tags.map((t) => TagLink(code, t))}
            ${secondary ? html`<span class="m-banc">${secondary}</span>` : ""}
          </span>
          ${
            transaction.notes
              ? html`<span class="m-extra t-caption">${transaction.notes}</span>`
              : ""
          }
        </div>
      </div>
    </td>
    <td class="mv-categoria">${CategoryCell({ code, transaction, canEdit })}</td>
    <td class="r mv-import">${Amount(transaction.amount)}</td>
  </tr>` as Html;
}

function TagLink(code: string, tag: string): Html {
  return html`<a class="tag" href="/e/${code}/etiquetes/${encodeURIComponent(tag)}">${tag}</a>` as Html;
}

/** Multiple selector of cards (last 4 digits) used on the account. */
export function CardFilter({
  cards,
  selected,
  oob = false,
}: {
  cards: string[];
  selected: string[];
  oob?: boolean;
}): Html {
  if (cards.length === 0) return html`` as Html;
  return html`<fieldset
    ${oobAttributes("filtre-targetes", oob)}
    class="filtre-tipus filtre-targetes"
  >
    <legend class="camp-etiqueta">Targeta</legend>
    ${cards.map((t) =>
      Checkbox({
        name: "targeta",
        value: t,
        tag: `*${t}`,
        marked: selected.includes(t),
      }),
    )}
  </fieldset>` as Html;
}

function monthAndYear(date: string): string {
  return `${monthName(date)} ${date.slice(0, 4)}`;
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Desembre 2026", "Des d'octubre 2026", "Tot l'historial". */
export function periodText(filters: TransactionFilters, today: string): string {
  const start = periodStart(filters, today);
  const end = filters.to;

  if (start === null) return end === null ? "Tot l'historial" : `Fins al ${shortDate(end)}`;
  const wholeMonth = start.endsWith("-01");
  if (end === null) {
    if (filters.des === null && filters.vista) return "Aquest any";
    if (filters.des === null) return capitalized(monthAndYear(start));
    if (!wholeMonth) return `Des del ${shortDate(start)}`;
    const name = monthAndYear(start);
    return `Des ${/^[aeiou]/.test(name) ? "d'" : "de "}${name}`;
  }
  const lastOfMonth = addDays(`${addMonths(start.slice(0, 7), 1)}-01`, -1);
  if (wholeMonth && end === lastOfMonth) return capitalized(monthAndYear(start));
  return `${shortDate(start)} – ${shortDate(end)}`;
}

/** The words on the period chip. Swapped alone, so the open popover stays open. */
export function PeriodLabel({
  filters,
  oob = false,
}: {
  filters: TransactionFilters;
  oob?: boolean;
}): Html {
  return html`<span ${oobAttributes("etiqueta-periode", oob)}
    >${periodText(filters, todayLocal())}</span
  >` as Html;
}

/** The CSV of exactly what the list shows, all pages. */
export function ExportLink({
  code,
  filters,
  oob = false,
}: {
  code: string;
  filters: TransactionFilters;
  oob?: boolean;
}): Html {
  const query = transactionFiltersToQuery({ ...filters, pagina: 0 });
  return html`<a
    ${oobAttributes("exporta-moviments", oob)}
    class="btn moviments-exporta"
    href="/e/${code}/moviments/moviments.csv${query}"
    >${Icon("download", "sm")}<span>Exporta</span></a
  >` as Html;
}

export interface FilterBarProps {
  code: string;
  filters: TransactionFilters;
  accountList: { value: number; text: string }[];
  merchantList?: { value: number; text: string }[];
  groups: CategoryGroup[];
  knownTags?: string[];
  knownCards?: string[];
}

/** A native select drawn as a chip: it shows its own value and needs no script. */
function SelectChip({
  name,
  label,
  value,
  options = [],
  groups = [],
}: {
  name: string;
  label: string;
  value: number | string | null;
  options?: { value: number | string; text: string }[];
  groups?: CategoryGroup[];
}): Html {
  const option = (o: { value: number | string; text: string }) =>
    html`<option value="${o.value}" ${o.value === value ? raw("selected") : ""}>
      ${o.text}
    </option>`;
  return html`<select class="filter filtre-select" name="${name}" aria-label="${label}">
    <option value="">${label}</option>
    ${options.map(option)}
    ${groups.map((g) => html`<optgroup label="${g.tag}">${g.options.map(option)}</optgroup>`)}
  </select>` as Html;
}

export function FilterBar({
  code,
  filters,
  accountList,
  merchantList = [],
  groups,
  knownTags = [],
  knownCards = [],
}: FilterBarProps): Html {
  const tag = filters.etiqueta;
  // Transferències has two short lists, where most of these would say nothing.
  const all = filters.vista === null;
  const tags = tag && !knownTags.includes(tag) ? [tag, ...knownTags] : knownTags;

  // The search field lives in the page head and belongs here through `form`.
  return html`<form
    id="filtres"
    class="filtres"
    hx-get="/e/${code}/moviments/fragment/taula"
    hx-target="#taula-moviments"
    hx-swap="outerHTML"
    hx-trigger="change, submit, keyup changed delay:300ms from:input[name='cerca'], search from:input[name='cerca']"
  >
    <details class="filtre-mes" name="filtre">
      <summary class="filter is-set">
        ${Icon("calendar")}${PeriodLabel({ filters })}${Icon("chev-down")}
      </summary>
      <div class="filtre-caixa card">
        <label class="field">
          <span class="label">Des de</span>
          <input class="input" type="date" name="des" value="${filters.des ?? ""}" />
        </label>
        <label class="field">
          <span class="label">Fins a</span>
          <input class="input" type="date" name="fins" value="${filters.to ?? ""}" />
        </label>
      </div>
    </details>

    ${
      all
        ? html`${SelectChip({ name: "categoria", label: "Categoria", value: filters.categoria, groups })}
          ${SelectChip({ name: "comerc", label: "Comerç", value: filters.comerc, options: merchantList })}`
        : html`<input type="hidden" name="vista" value="${filters.vista}" />`
    }
    ${
      accountList.length > 1
        ? SelectChip({
            name: "compte",
            label: "Compte",
            value: filters.compte,
            options: accountList,
          })
        : ""
    }
    ${
      all
        ? SelectChip({
            name: "etiqueta",
            label: "Etiqueta",
            value: tag,
            options: tags.map((t) => ({ value: t, text: t })),
          })
        : ""
    }

    <details class="filtre-mes" name="filtre">
      <summary class="filter filtre-import">Import${Icon("chev-down")}</summary>
      <div class="filtre-caixa card">
        <label class="field">
          <span class="label">Com a mínim (€)</span>
          <input class="input" type="number" name="import_min" min="0" step="0.01"
            inputmode="decimal" placeholder=" " value="${filters.import_min ?? ""}" />
        </label>
        <label class="field">
          <span class="label">Com a molt (€)</span>
          <input class="input" type="number" name="import_max" min="0" step="0.01"
            inputmode="decimal" placeholder=" " value="${filters.import_max ?? ""}" />
        </label>
      </div>
    </details>

    ${all ? OtherFilters({ filters, knownCards }) : ""}

    ${filters.periode === "tot" ? html`<input type="hidden" name="periode" value="tot" />` : ""}
    ${TagDatalist(knownTags)}
  </form>` as Html;
}

/** «Més filtres»: what is asked for less often. */
function OtherFilters({
  filters,
  knownCards,
}: {
  filters: TransactionFilters;
  knownCards: string[];
}): Html {
  return html`<details class="filtre-mes" name="filtre">
      <summary class="filter filtre-altres">Més filtres${Icon("chev-down")}</summary>
      <div class="filtre-caixa card">
        <fieldset class="filtre-tipus">
          <legend class="camp-etiqueta">Tipus</legend>
          ${OPERATION_TYPE_LABELS.map(({ value, text }) =>
            Checkbox({ name: "tipus", value, tag: text, marked: filters.type.includes(value) }),
          )}
        </fieldset>
        ${CardFilter({ cards: knownCards, selected: filters.card })}
        ${Checkbox({
          name: "sense_classificar",
          value: "1",
          tag: "Només sense classificar",
          marked: filters.sense_classificar,
        })}
        ${Checkbox({
          name: "revisio",
          value: "1",
          tag: "Només per revisar",
          marked: filters.revisio,
        })}
        ${Checkbox({
          name: "sense_traspassos",
          value: "1",
          tag: "Amaga els traspassos",
          marked: filters.sense_traspassos,
        })}
        ${Checkbox({
          name: "recurrents",
          value: "1",
          tag: "Només recurrents",
          marked: filters.recurrents,
        })}
        <label class="field">
          <span class="label">Sentit</span>
          <select class="select" name="sentit">
            <option value="">Ingressos i despeses</option>
            <option value="ingressos" ${filters.sentit === "ingressos" ? raw("selected") : ""}>
              Només ingressos
            </option>
            <option value="despeses" ${filters.sentit === "despeses" ? raw("selected") : ""}>
              Només despeses
            </option>
          </select>
        </label>
      </div>
    </details>` as Html;
}

// --- Transferències ---------------------------------------------------------

/** Rows drawn before «Mostra'n N més». */
const TRANSFERS_SHOWN = 8;

const accountOf = (leg: TransactionView | null) => leg?.accountName ?? "Un altre compte";

function PairRow({ code, espai, pair }: { code: string; espai: string; pair: TransferPair }) {
  const { own, otherEspai } = pair;
  const day = shortDate(own.bookingDate);
  const between =
    pair.out && pair.in && !otherEspai
      ? html`Dins de ${espai}`
      : otherEspai
        ? html`<span class="dot" style="background:${safeColor(otherEspai.color) ?? ""}"></span>
            Espai ${otherEspai.name}`
        : "Fora d'aquest espai";
  return html`<tr>
    <td class="traspas-dia num t-2">${day}</td>
    <td class="traspas-qui">
      <button
        type="button"
        class="m-obre traspas-comptes"
        aria-label="De ${accountOf(pair.out)} a ${accountOf(pair.in)}, ${balance(pair.amount)}"
        hx-get="/e/${code}/moviments/${own.id}/fragment/traspas"
        hx-target="#detall"
        hx-swap="innerHTML"
      >
        <span class="m-name">${accountOf(pair.out)}</span>
        ${Icon("arrow-right", "sm")}
        <span class="m-name">${accountOf(pair.in)}</span>
      </button>
      <span class="m-meta"><span class="traspas-dia-curt num">${day} ·</span>${between}</span>
    </td>
    <td class="r"><span class="amt">${balance(pair.amount)}</span></td>
  </tr>`;
}

function SectionHead(props: { title: string; sub: string; count: string; total: Html }): Html {
  return html`<div class="card-head">
    <div>
      <h2 class="t-h2">${props.title}</h2>
      <p class="t-small t-2">${props.sub}</p>
    </div>
    <span class="t-small t-2">${props.count} · ${props.total}</span>
  </div>` as Html;
}

const counted = (n: number, one: string, many: string) =>
  `${String(n)} ${n === 1 ? one : many}`;

/** Transfers with somebody else. They are ordinary movements, and open like one. */
function OutsideTransfers(props: {
  code: string;
  title: string;
  sub: string;
  page: TransactionsPage;
  canEdit: boolean;
}): Html | "" {
  const { code, title, sub, page, canEdit } = props;
  if (page.total === 0) return "";
  const rows = (items: TransactionView[], label: string) =>
    MovementTable({ code, page: { ...page, items }, canEdit, selectable: false, label });
  const rest = page.items.slice(TRANSFERS_SHOWN);

  return html`<section class="card">
    ${SectionHead({
      title,
      sub,
      count: counted(page.total, "moviment", "moviments"),
      total: Amount(page.totalAmount),
    })}
    ${rows(page.items.slice(0, TRANSFERS_SHOWN), title)}
    ${
      rest.length === 0
        ? ""
        : html`<details class="transferencies-mes">
            <summary class="btn btn-ghost btn-sm">
              Mostra'n ${String(rest.length)} més${Icon("chev-down", "sm")}
            </summary>
            ${rows(rest, `${title}, la resta`)}
          </details>`
    }
    ${
      page.total > page.items.length
        ? html`<p class="card-pad t-caption">
            N'hi ha ${String(page.total - page.items.length)} de més antics. Tria un període més
            curt per veure'ls.
          </p>`
        : ""
    }
  </section>` as Html;
}

export interface TransfersProps {
  code: string;
  /** This espai's name. */
  espai: string;
  transfers: TransferList;
  filters: TransactionFilters;
  canEdit: boolean;
}

/** The list of Transferències: what moved between the person's accounts, and what left. */
export function Transfers({ code, espai, transfers, filters, canEdit }: TransfersProps): Html {
  const { pairs, sent, received } = transfers;
  const moved = pairs.reduce((acc, pair) => acc.plus(decimal(pair.amount)), decimal("0"));
  const everything = transactionFiltersToQuery({
    ...filters,
    des: null,
    to: null,
    periode: "tot",
  });

  return html`<div id="taula-moviments" class="taula-carregant transferencies">
    ${
      pairs.length + sent.total + received.total === 0
        ? html`${EmptyState({ title: "Cap transferència en aquest període." })}
            ${
              filters.periode === "tot"
                ? ""
                : html`<div class="moviments-abans">
                    <a class="btn btn-ghost btn-sm" href="/e/${code}/moviments${everything}"
                      >Mostra tot l'historial</a
                    >
                  </div>`
            }`
        : ""
    }
    ${
      pairs.length === 0
        ? ""
        : html`<section class="card">
            ${SectionHead({
              title: "Entre els teus comptes",
              sub: "No són ni despesa ni ingrés: queden fora dels totals.",
              count: counted(pairs.length, "traspàs", "traspassos"),
              total: html`<span class="amt">${balance(moved)}</span>` as Html,
            })}
            <table class="tbl traspassos-taula" aria-label="Traspassos entre els teus comptes">
              <tbody>
                ${pairs.map((pair) => PairRow({ code, espai, pair }))}
              </tbody>
            </table>
          </section>`
    }
    ${OutsideTransfers({
      code,
      title: "A altres persones",
      sub: "Compten com qualsevol altra despesa, a la seva categoria.",
      page: sent,
      canEdit,
    })}
    ${OutsideTransfers({
      code,
      title: "D'altres persones",
      sub: "Compten com qualsevol altre ingrés, a la seva categoria.",
      page: received,
      canEdit,
    })}
  </div>` as Html;
}

function PairLeg(props: { title: string; icon: IconName; leg: TransactionView | null }): Html {
  const { title, icon, leg } = props;
  return html`<div class="traspas-banda">
    <span class="sev sev-neutral">${Icon(icon, "sm")}</span>
    <div class="m-body">
      <span class="t-caption">${title}</span>
      <span class="m-name">${accountOf(leg)}</span>
      <span class="t-caption"
        >${
          leg
            ? `${shortDate(leg.bookingDate)} · ${leg.descriptionHint ?? leg.description}`
            : "Fora d'aquest espai"
        }</span
      >
    </div>
    ${leg ? Amount(leg.amount) : ""}
  </div>` as Html;
}

/** The panel of a pair: the two sides, and why the reports leave it out. */
export function TransferDetail({ code, pair }: { code: string; pair: TransferPair }): Html {
  const { own, out, in: into } = pair;
  const apart = out && into ? Math.abs(daysBetween(out.bookingDate, into.bookingDate)) : null;
  const when =
    apart === null
      ? ""
      : apart === 0
        ? ", el mateix dia"
        : `, amb ${counted(apart, "dia", "dies")} de diferència`;
  const link = `/e/${code}/moviments?des=${own.bookingDate}&fins=${own.bookingDate}&moviment=${String(own.id)}`;

  return html`<div class="detall-cos">
    <div class="detall-cap">
      <div class="m">
        <span class="av av-lg">${Icon("transfer", "lg")}</span>
        <div class="m-body">
          <h2 class="t-h3">Traspàs entre comptes</h2>
          <span class="t-caption">${dayHeader(own.bookingDate)}</span>
        </div>
      </div>
      <button
        type="button"
        class="btn btn-ghost btn-sm btn-icon"
        aria-label="Tanca el detall"
        onclick="document.getElementById('detall').replaceChildren()"
      >
        ${Icon("x", "sm")}
      </button>
    </div>
    <p class="t-kpi">${balance(pair.amount)}</p>
    <section class="detall-bloc">
      ${PairLeg({ title: "Surt", icon: "arrow-right", leg: out })}
      ${PairLeg({ title: "Entra", icon: "wallet", leg: into })}
    </section>
    <section class="detall-bloc">
      <h3 class="t-overline">Per què no compta</h3>
      <p class="t-small t-2">
        El mateix import surt d'un compte i entra en un altre${when}. Els diners només han
        canviat de lloc, i per això no surten als totals d'Informes.
      </p>
    </section>
    <section class="detall-bloc">
      <a class="t-small" href="${link}"
        >Obre ${own === out ? "la sortida" : "l'entrada"} a Moviments</a
      >
    </section>
  </div>` as Html;
}

// --- Review tray -------------------------------------------------------------

export interface ReviewRegionProps {
  code: string;
  espai: string;
  groups: ReviewGroup[];
  /** Comerços already accepted in this visit. Lives in the page URL. */
  fets: number;
  canEdit: boolean;
  /** Other espais this person can edit, by name. */
  others: string[];
  /** The comerç to land on. Absent means the first one left. */
  focusKey?: string;
}

export function ReviewRegion(props: ReviewRegionProps): Html {
  const { code, espai, groups, fets, canEdit } = props;
  // A viewer decides nothing, here or anywhere else from here.
  const others = canEdit ? props.others : [];
  if (groups.length === 0) {
    return html`<div id="revisio">
      ${EmptyState({
        title: "No hi ha res per revisar",
        body: "Tot té categoria.",
      })}
    </div>` as Html;
  }

  const movements = groups.reduce((n, group) => n + group.movements.length, 0);
  const proposals = groups.filter((group) => group.proposal !== null).length;
  const percent = progressPercent(fets, groups.length);
  const asked = groups.findIndex((group) => group.key === props.focusKey);
  const focusAt = asked < 0 ? 0 : asked;
  const focused = groups[focusAt];
  const place = fets + focusAt + 1;
  const total = fets + groups.length;

  return html`<div
    id="revisio"
    data-codi="${code}"
    data-espai="${espai}"
    data-fets="${String(fets)}"
  >
    <div class="revisio-cap">
      <div>
        <p class="revisio-index">${espai} · comerç ${String(place)} de ${String(total)}</p>
        <p class="revisio-resposta">${reviewAnswer(movements, groups.length)}</p>
        <p class="t-small t-muted">
          El que confirmis s'aplica a tot el comerç, dins
          de ${espai}.
        </p>
      </div>
      ${
        canEdit && proposals > 0
          ? html`<form
              hx-post="/e/${code}/moviments/revisio/accepta-propostes"
              hx-target="#revisio"
              hx-swap="outerHTML"
            >
              <input type="hidden" name="fets" value="${String(fets)}" />
              <button type="submit" class="btn">
                ${Icon("check", "sm")}${
                  proposals === 1
                    ? "Accepta la proposta"
                    : `Accepta les ${String(proposals)} propostes`
                }
              </button>
            </form>`
          : ""
      }
    </div>
    <div class="revisio-progres">
      <div class="bar" aria-hidden="true">
        <span style="width: ${String(percent)}%; background: var(--primary)"></span>
      </div>
      <span class="t-caption num">${progressLabel(fets, groups.length)}</span>
    </div>
    <div class="revisio-cos">
      <section class="card revisio-cua" aria-label="Cua de revisió">
        ${groups.map((group, index) =>
          ReviewMerchantRow({
            code,
            espai,
            group,
            fets,
            canEdit,
            focus: index === focusAt,
            others,
          }),
        )}
      </section>
      ${
        focused
          ? html`<aside class="revisio-costat">
              ${ReviewPanel({ espai, group: focused, others })}
              ${ReviewShortcuts()}
            </aside>`
          : ""
      }
    </div>
  </div>` as Html;
}

function ReviewMerchantRow(props: {
  code: string;
  espai: string;
  group: ReviewGroup;
  fets: number;
  canEdit: boolean;
  focus: boolean;
  others: string[];
}): Html {
  const { code, espai, group, fets, canEdit, focus, others } = props;
  const proposal = group.proposal;
  const dates = reviewDateSpan(group.movements.map((m) => m.bookingDate));
  const one = group.movements.length === 1 ? group.movements[0] : undefined;
  const phrase = proposal ? willApply(group.movements.length, espai) : "";
  const parent = proposal?.parentName ?? "";
  const categoryName = proposal?.name ?? "";

  return html`<article
    class="review-row${focus ? " is-focus" : ""}"
    id="revisio-${group.key}"
    data-clau="${group.key}"
    data-nom="${group.displayName}"
    data-categoria="${proposal ? String(proposal.id) : ""}"
    data-nom-categoria="${categoryName}"
    data-pare="${parent}"
    data-n="${String(group.movements.length)}"
    data-frase="${phrase}"
    data-abast="${willApply(group.movements.length, espai)}"
    data-abast-tambe="${willApplyAlso(group.movements.length, espai, others)}"
    data-pot-recordar="${group.canShare ? "1" : "0"}"
    data-pot-renombrar="${group.canRename ? "1" : "0"}"
    tabindex="-1"
  >
    <span class="av">${initialOf(group.displayName)}</span>
    <div class="m-body">
      <span class="m-name">${group.displayName}</span>
      <span class="m-meta">
        <span class="num">
          ${one ? dates : `${String(group.movements.length)} moviments · ${dates}`}
        </span>
        ${one?.last4 ? html`<span class="acct">${Icon("card")}·${one.last4}</span>` : ""}
      </span>
      ${group.caption ? html`<span class="t-caption">${group.caption}</span>` : ""}
      <ul class="revisio-moviments">
        ${group.movements.map(
          (movement) => html`<li>
            <span class="num">
              ${shortDate(movement.bookingDate)}${movement.last4 ? ` · ·${movement.last4}` : ""}
            </span>
            ${Amount(movement.amount)}
          </li>`,
        )}
      </ul>
    </div>
    <div class="revisio-tries">
      ${
        proposal
          ? html`${CategoryChip({
              name: proposal.name,
              parent: proposal.parentName ?? undefined,
              state: "suggested",
              icon: "bulb",
            })}
            <div class="revisio-alts">
              ${group.alternatives.map(
                (alt, index) => html`<button
                  type="button"
                  class="alt"
                  data-alternativa
                  data-categoria="${String(alt.id)}"
                  data-nom-categoria="${alt.name}"
                  data-pare="${alt.parentName ?? ""}"
                >
                  <span class="kbd">${String(index + 1)}</span>${alt.name}
                </button>`,
              )}
              ${
                canEdit
                  ? html`<button
                      type="button"
                      class="alt"
                      data-obre-menu
                      data-origen="revisio"
                      data-recorda="1"
                    >
                      <span class="revisio-altra-curt">Una altra…</span>
                      <span class="revisio-altra-llarg">Una altra categoria</span>
                    </button>`
                  : ""
              }
            </div>`
          : html`${CategoryChip({
              name: "Sense proposta: tria'n una",
              state: "empty",
              icon: "plus",
            })}
            ${
              canEdit
                ? html`<button
                    type="button"
                    class="btn btn-sm"
                    data-obre-menu
                    data-origen="revisio"
                    data-recorda="1"
                  >
                    <span class="revisio-altra-curt">Tria…</span>
                    <span class="revisio-altra-llarg">Una altra categoria</span>
                  </button>`
                : ""
            }`
      }
    </div>
    ${Amount(group.amount)}
    ${
      canEdit && proposal
        ? html`<form
            hx-post="/e/${code}/moviments/revisio/accepta"
            hx-target="#revisio"
            hx-swap="outerHTML"
            ${focus ? raw('hx-include="#si-acceptes"') : ""}
          >
            <input type="hidden" name="clau" value="${group.key}" />
            <input type="hidden" name="fets" value="${String(fets)}" />
            ${focus ? "" : html`<input type="hidden" name="nom_comerc" value="${group.displayName}" />`}
            <button
              type="submit"
              class="btn btn-sm${focus ? " btn-primary" : ""}"
              name="category_id"
              value="${String(proposal.id)}"
            >
              <span class="revisio-accepta-curt">Accepta</span>
              ${proposal ? html`<span class="revisio-accepta-nom">${proposal.name}</span>` : ""}
              ${focus ? html`<span class="kbd">↵</span>` : ""}
            </button>
          </form>`
        : html`<span></span>`
    }
    ${
      canEdit
        ? html`<button type="button" class="btn btn-sm revisio-salta" data-salta>Salta</button>`
        : ""
    }
  </article>` as Html;
}

function ReviewPanel(props: { espai: string; group: ReviewGroup; others: string[] }): Html {
  const { espai, group, others } = props;
  const proposal = group.proposal;
  const category = proposal
    ? `${proposal.parentName ? `${proposal.parentName} › ` : ""}${proposal.name}`
    : "";
  const label = alsoLabel(others);

  return html`<section class="card card-pad revisio-panel" aria-label="Què passarà">
    <span class="t-overline">Si acceptes</span>
    <p class="revisio-decidir" id="si-acceptes-titol">
      ${group.displayName}
      ${proposal ? html`<span class="t-muted"> → </span>${category}` : html`<span class="t-muted"> · tria una categoria</span>`}
    </p>
    <p class="t-small t-2" id="si-acceptes-nota">
      ${proposal ? willApply(group.movements.length, espai) : "Cal una categoria per confirmar-lo."}
    </p>
    <div id="si-acceptes">
      <div class="field"${group.canRename ? "" : " hidden"}>
        <label class="label" for="rv-nom">Nom del comerç</label>
        <input
          id="rv-nom"
          class="input"
          name="nom_comerc"
          value="${group.displayName}"
          maxlength="200"
          autocomplete="off"
          ${group.canRename ? "" : "disabled"}
        />
        <span class="help">Es mostrarà així a tot arreu.</span>
      </div>
      ${
        label !== ""
          ? html`<label class="check t-small"${group.canShare ? "" : " hidden"}>
              <input type="checkbox" name="tambe" value="1" ${group.canShare ? "" : "disabled"} />${label}
            </label>`
          : ""
      }
    </div>
  </section>` as Html;
}

function ReviewShortcuts(): Html {
  return html`<section class="card card-pad revisio-dreceres" aria-label="Dreceres de teclat">
    <span class="t-overline">${Icon("keyboard", "sm")}Dreceres</span>
    <div class="revisio-tecla">
      <span><span class="kbd">J</span><span class="kbd">K</span></span>Següent · anterior
    </div>
    <div class="revisio-tecla"><span><span class="kbd">↵</span></span>Accepta la proposta</div>
    <div class="revisio-tecla">
      <span><span class="kbd">1</span><span class="kbd">2</span></span>Tria una alternativa
    </div>
    <div class="revisio-tecla"><span><span class="kbd">E</span></span>Una altra categoria</div>
    <div class="revisio-tecla"><span><span class="kbd">S</span></span>Salta per ara</div>
  </section>` as Html;
}

/** Bulk accept. The button lives about six seconds; the script clears it. */
export function UndoToast(props: {
  code: string;
  message: string;
  token: string;
  fets: number;
}): Html {
  return html`<div ${oobWrapper("toast")}>
    <div class="toast" role="status" data-desfes-ms="6000">
      <span class="toast-check">${Icon("check", "sm")}</span>
      <span>${props.message}</span>
      <form
        hx-post="/e/${props.code}/moviments/revisio/desfes"
        hx-target="#revisio"
        hx-swap="outerHTML"
      >
        <input type="hidden" name="testimoni" value="${props.token}" />
        <input type="hidden" name="fets" value="${String(props.fets)}" />
        <button type="submit" class="btn btn-sm">Desfés</button>
      </form>
    </div>
  </div>` as Html;
}

/**
 * The category menu. One dialog for Per revisar and for every Moviments chip.
 * Search, keys and the phone sheet are in `public/revisio.js`; this is the tree.
 */
export function CategoryMenu(props: {
  catalog: CatalogCategory[];
  recents: CatalogCategory[];
  oob?: boolean;
}): Html {
  const top = props.catalog.filter(
    (category) => category.parentId === null && category.kind !== "transfer",
  );
  const leaves = leavesOf(props.catalog).filter((category) => category.kind !== "transfer");
  const childrenOf = new Map<number, CatalogCategory[]>();
  for (const leaf of leaves) {
    if (leaf.parentId === null) continue;
    const list = childrenOf.get(leaf.parentId);
    if (list) list.push(leaf);
    else childrenOf.set(leaf.parentId, [leaf]);
  }
  const branches = top.filter((parent) => (childrenOf.get(parent.id) ?? []).length > 0);
  const topLeaves = leaves.filter((leaf) => leaf.parentId === null);

  return html`<dialog
    ${oobAttributes("menu-categoria", props.oob ?? false)}
    class="menu-categoria"
    closedby="any"
    aria-labelledby="menu-categoria-titol"
  >
    <p id="menu-categoria-titol" class="t-overline">Categoria</p>
    <input
      id="menu-categoria-cerca"
      class="input"
      type="search"
      placeholder="Cerca una categoria"
      autocomplete="off"
      autofocus
    />
    <div class="menu-recents">
      ${props.recents.slice(0, 6).map(
        (category, index) => html`<button
          type="button"
          class="menu-fila"
          data-fulla
          data-recent
          data-tecla="${String(index + 1)}"
          data-categoria="${String(category.id)}"
          data-nom="${category.name}"
          data-pare="${category.parentName ?? ""}"
        >
          <span class="kbd">${String(index + 1)}</span>${
            category.parentName
              ? html`<span class="parent">${category.parentName} ›</span>`
              : ""
          }${category.name}
        </button>`,
      )}
    </div>
    <div class="menu-arbre">
      ${branches.map((parent) => {
        const children = childrenOf.get(parent.id) ?? [];
        return html`<div class="menu-branca" data-branca data-nom="${parent.name}">
          <p class="menu-pare">${parent.name}</p>
          ${children.map(
            (category) => html`<button
              type="button"
              class="menu-fila"
              data-fulla
              data-categoria="${String(category.id)}"
              data-nom="${category.name}"
              data-pare="${parent.name}"
            >
              ${category.name}
            </button>`,
          )}
        </div>`;
      })}
      ${topLeaves.map(
        (category) => html`<button
          type="button"
          class="menu-fila"
          data-fulla
          data-categoria="${String(category.id)}"
          data-nom="${category.name}"
          data-pare=""
        >
          ${category.name}
        </button>`,
      )}
    </div>
    <div class="menu-crea" data-crea hidden>
      <p class="t-overline">Crea-la</p>
      <label class="field">
        <span class="label">Nom</span>
        <input class="input" type="text" data-crea-nom maxlength="120" />
      </label>
      <label class="field">
        <span class="label">Dins de</span>
        <select class="input" data-crea-pare>
          ${top.map(
            (parent) => html`<option value="${String(parent.id)}">${parent.name}</option>`,
          )}
        </select>
      </label>
      <p class="help">Hereta el color i el tipus del pare.</p>
      <button type="button" class="btn btn-sm btn-primary" data-crea-aplica>Crea i aplica</button>
    </div>
    <label class="check t-small" data-recorda-caixa>
      <input type="checkbox" data-recorda-marca />Recorda-ho per a
      <span data-recorda-nom></span>
    </label>
    <p class="t-small t-muted" data-recorda-nota></p>
  </dialog>` as Html;
}

export const DetailPlaceholder = (): Html =>
  html`<p class="page-sub">Tria un moviment per veure'n el detall.</p>` as Html;

/** What a refused form of the panel puts back, with what the person typed. */
export interface DetailErrors {
  alias?: { value: string; message: string };
  date?: { value: string; message: string };
  tag?: { value: string; message: string };
  note?: { value: string; message: string };
  cover?: { value: string; income: string; message: string };
}

export interface DetailProps {
  code: string;
  transaction: TransactionView;
  canEdit: boolean;
  rule?: MerchantRule | null;
  covers?: Covers;
  errors?: DetailErrors;
}

function fieldError(message: string | undefined): Html | "" {
  return message ? (html`<p class="help is-invalid" role="alert">${message}</p>` as Html) : "";
}

/** «d'Amazon», «de Repsol». */
function ofName(name: string): Html {
  return html`${/^[aeiouàèéíòóúh]/i.test(name) ? "d'" : "de "}<b>${name}</b>` as Html;
}

/** The stored rule in words, and the way to change it. */
function RuleSection({ code, transaction, canEdit, rule }: DetailProps): Html | "" {
  if (!rule) return "";
  const sentence =
    rule.category === null
      ? html`No hi ha cap regla per als moviments ${ofName(rule.merchant)}.`
      : rule.confirmed
        ? html`Tots els moviments ${ofName(rule.merchant)} van a ${rule.category}, en aquest
          espai.`
        : html`Els moviments ${ofName(rule.merchant)} es proposen com a ${rule.category}; encara
          cal confirmar-ho.`;
  return html`<section class="detall-bloc">
    <span class="t-overline">Regla</span>
    <p class="t-small">${sentence}</p>
    ${
      canEdit
        ? html`<button
            type="button"
            class="enllac"
            ${menuAttributes(code, transaction, { remember: true })}
          >
            ${rule.category === null ? "Posa una regla" : "Canvia la regla"}
          </button>`
        : ""
    }
  </section>` as Html;
}

/** «12 des. 2026», with the year only when it is not the expense's. */
function coverDay(day: string, beside: string): string {
  const year = day.slice(0, 4);
  return year === beside.slice(0, 4) ? shortDate(day) : `${shortDate(day)} ${year}`;
}

/** What pays for an expense, or which expenses an income pays for. */
function CoversSection({
  code,
  transaction,
  canEdit,
  covers,
  errors,
  form,
}: DetailProps & { form: (action: string) => unknown }): Html | "" {
  if (!covers) return "";
  const isExpense = decimal(transaction.amount).isNegative();
  const lines = isExpense ? covers.coveredBy : covers.covers;
  const error = errors?.cover;
  if (lines.length === 0 && covers.options.length === 0 && !error) return "";

  const line = ({ id, movement, amount }: CoverLine) => {
    const day = movement.bookingDate;
    return html`<li class="detall-cobertura">
      <span class="m-body">
        <a
          class="t-small"
          href="/e/${code}/moviments?des=${day}&fins=${day}&moviment=${String(movement.id)}"
          >${movement.title}</a
        >
        <span class="t-caption"
          >${coverDay(day, transaction.bookingDate)}${
            movement.transferGroupId ? " · D'un altre espai" : ""
          }</span
        >
      </span>
      <span class="amt t-small">${balance(amount)}</span>
      ${
        canEdit && isExpense
          ? html`<form ${form("cobertures/treure")}>
              <input type="hidden" name="cobertura" value="${String(id)}" />
              <button
                type="submit"
                class="btn btn-ghost btn-sm btn-icon"
                aria-label="Treu el lligam amb ${movement.title}"
              >
                ${Icon("x", "xs")}
              </button>
            </form>`
          : ""
      }
    </li>`;
  };
  const paused = isExpense && lines.length > 0 && coveredOf(transaction).isZero();

  return html`<section class="detall-bloc">
    <span class="t-overline">${isExpense ? "Coberta per" : "Cobreix"}</span>
    ${lines.length > 0 ? html`<ul class="detall-cobertures">${lines.map(line)}</ul>` : ""}
    ${
      paused
        ? html`<p class="help">
            Ara no compta: un dels dos moviments és fora dels informes o és un traspàs entre
            comptes d'aquest espai.
          </p>`
        : ""
    }
    ${
      covers.options.length > 0
        ? html`<form class="detall-nota" ${form("cobertures")}>
            ${
              lines.length > 0
                ? html`<p class="t-small">Queden ${balance(covers.left)} per cobrir.</p>`
                : html`<p class="help">
                    Si han entrat diners per pagar-la, tria'ls: la part coberta no comptarà ni
                    com a despesa ni com a ingrés.
                  </p>`
            }
            <label class="label" for="detall-ingres">Diners que la cobreixen</label>
            <select class="select" id="detall-ingres" name="ingres">
              <option value="">Tria un ingrés</option>
              ${covers.options.map(
                ({ movement, left }) => html`<option
                  value="${String(movement.id)}"
                  ${error?.income === String(movement.id) ? raw("selected") : ""}
                >
                  ${balance(left)} · ${coverDay(movement.bookingDate, transaction.bookingDate)} ·
                  ${movement.title}${movement.transferGroupId ? " (un altre espai)" : ""}
                </option>`,
              )}
            </select>
            <label class="label" for="detall-cobert">Import</label>
            <input
              class="input"
              id="detall-cobert"
              type="text"
              inputmode="decimal"
              name="import_cobert"
              maxlength="20"
              placeholder="Tot el que es pugui"
              value="${error?.value ?? ""}"
            />
            ${fieldError(error?.message)}
            <button type="submit" class="btn btn-sm">Lliga'ls</button>
          </form>`
        : fieldError(error?.message)
    }
  </section>` as Html;
}

/** What the bank said, and on which account. A masked movement keeps its secret. */
function BankSection({ transaction }: { transaction: TransactionView }): Html {
  const concept = transaction.isMasked
    ? "Amagat"
    : (transaction.descriptionHint ?? transaction.description);
  const account = [transaction.accountName, transaction.ibanMasked].filter(Boolean).join(" · ");
  return html`<section class="detall-bloc">
    <span class="t-overline">Del banc</span>
    <dl class="detall-banc">
      <dt class="t-caption">Concepte</dt>
      <dd class="t-small">${concept}</dd>
      <dt class="t-caption">Compte</dt>
      <dd class="t-small">${account}</dd>
    </dl>
  </section>` as Html;
}

/** The side panel for one movement. Not a page. */
export function Detail(props: DetailProps): Html {
  const { code, transaction, canEdit, errors = {} } = props;
  const title = transaction.title;
  const base = `/e/${code}/moviments/${transaction.id}`;
  // Every form of the panel swaps the row and asks for the panel back.
  const form = (action: string) =>
    raw(
      `hx-post="${base}/${action}" hx-target="#moviment-${transaction.id}" hx-swap="outerHTML" hx-disabled-elt="find button"`,
    );
  const panel = raw('<input type="hidden" name="detall" value="1" />');
  const tags = canEdit
    ? html`<span class="detall-etiquetes">
          ${transaction.tags.map(
            (t) => html`<form class="detall-etiqueta" ${form("etiquetes/treure")}>
              ${panel}
              ${TagLink(code, t)}
              <input type="hidden" name="etiqueta" value="${t}" />
              <button
                type="submit"
                class="btn btn-ghost btn-sm btn-icon"
                aria-label="Treu l'etiqueta ${t}"
              >
                ${Icon("x", "xs")}
              </button>
            </form>`,
          )}
        </span>
        <form class="detall-afegeix" ${form("etiquetes")}>
          ${panel}
          <input
            class="input"
            type="text"
            name="nova_etiqueta"
            list="etiquetes-espai"
            maxlength="40"
            autocomplete="off"
            value="${errors.tag?.value ?? ""}"
            aria-label="Afegeix una etiqueta"
          />
          <button type="submit" class="btn btn-sm">Afegeix</button>
        </form>
        ${fieldError(errors.tag?.message)}`
    : html`<span class="detall-etiquetes"
        >${transaction.tags.map((t) => TagLink(code, t))}</span
      >`;

  // Open when there is something in it to see.
  const open =
    errors.alias || errors.date || transaction.isMasked || transaction.reportingDateManual;

  return html`<div class="detall-cos" data-obert="${String(transaction.id)}">
    <div class="detall-cap">
      ${Merchant({ title, meta: transaction.accountLabel ?? "" })}
      <button
        type="button"
        class="btn btn-ghost btn-sm btn-icon"
        aria-label="Tanca el detall"
        onclick="document.getElementById('detall').replaceChildren()"
      >
        ${Icon("x", "sm")}
      </button>
    </div>
    <p class="t-kpi">${Amount(transaction.amount)}</p>
    <p class="t-caption">
      ${dayHeader(transaction.bookingDate)}${
        transaction.last4 ? html` · ${CardMeta({ last4: transaction.last4 })}` : ""
      }
    </p>
    <p class="detall-marques">${Flags({ code, transaction })}</p>

    <section class="detall-bloc">
      <span class="label">Categoria</span>
      <span class="detall-etiquetes">
        ${CategoryCell({ code, transaction, canEdit })}
        <span class="t-caption">${Origin[transaction.categorySource].text}</span>
      </span>
      <span class="label">Etiquetes</span>
      ${tags}
      ${
        canEdit
          ? html`<form class="detall-nota" ${form("nota")}>
              <label class="label" for="detall-nota">Nota</label>
              <textarea
                class="textarea"
                id="detall-nota"
                name="nota"
                maxlength="500"
                placeholder="Per a què era?"
              >${errors.note?.value ?? transaction.notes}</textarea>
              ${fieldError(errors.note?.message)}
              <button type="submit" class="btn btn-sm">Desa la nota</button>
            </form>`
          : transaction.notes
            ? html`<span class="label">Nota</span>
              <p class="t-small">${transaction.notes}</p>`
            : ""
      }
    </section>

    ${CoversSection({ ...props, form })} ${RuleSection(props)} ${BankSection({ transaction })}

    ${
      canEdit
        ? html`<details class="detall-mes" ${open ? raw("open") : ""}>
            <summary class="t-overline">Nom i data</summary>
            <form class="detall-bloc" ${form("concepte")}>
              ${panel}
              <label class="label" for="detall-alias">Com vols que es vegi</label>
              <input
                class="input"
                id="detall-alias"
                type="text"
                name="display_description"
                value="${errors.alias?.value ?? (transaction.isMasked ? transaction.description : "")}"
                maxlength="200"
                placeholder="${transaction.description}"
              />
              <p class="help">
                Si hi poses un text, amaga el concepte del banc i el comerç, i el moviment
                deixa de trobar-se cercant-los. Deixa-ho buit per tornar-ho a ensenyar.
              </p>
              ${fieldError(errors.alias?.message)}
              <button type="submit" class="btn btn-sm">Desa el nom</button>
            </form>
            <form class="detall-bloc" ${form("data-comptabilitat")}>
              ${panel}
              <label class="label" for="detall-data">Data als informes</label>
              <input
                class="input"
                id="detall-data"
                type="date"
                name="data_comptabilitat"
                value="${errors.date?.value ?? transaction.reportingDate}"
              />
              <p class="help">
                Data del banc: ${shortDate(transaction.bookingDate)} Deixa-ho buit per tornar a
                la regla automàtica (la nòmina dels dies 28–31 compta el mes següent).
              </p>
              ${fieldError(errors.date?.message)}
              <button type="submit" class="btn btn-sm">Desa la data</button>
            </form>
          </details>
          ${
            // A paired transfer is already outside the reports.
            transaction.transferGroupId
              ? ""
              : html`<form class="detall-bloc" ${form("informes")}>
                  <input
                    type="hidden"
                    name="exclou"
                    value="${transaction.isExcluded ? "0" : "1"}"
                  />
                  <button type="submit" class="btn btn-sm btn-ghost">
                    ${Icon("eye-off", "sm")}${
                      transaction.isExcluded
                        ? "Torna'l als informes"
                        : "Deixa'l fora dels informes"
                    }
                  </button>
                </form>`
          }`
        : ""
    }
  </div>` as Html;
}
