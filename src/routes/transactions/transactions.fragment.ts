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
  CategoryChip,
  DayHead,
  EmptyState,
  Icon,
  Merchant,
  initialOf,
} from "../../components/ui.ts";
import { dayHeader } from "../../lib/format.ts";
import type { CategorySource } from "../../db/schema/index.ts";
import { Spinner, Pagination, DataTable } from "../../components/views.ts";
import type { Html } from "../../lib/html.ts";
import { money, shortDate } from "../../lib/format.ts";
import { oobAttributes, oobWrapper } from "../../lib/oob.ts";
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
import type { TransactionView, TransactionsPage } from "../../services/transactions.ts";
import {
  OPERATION_TYPE_LABELS,
  PER_PAGE,
  transactionFiltersToQuery,
  type TransactionFilters,
} from "./transactions.schema.ts";

/** Where the category came from, in Catalan. */
const Origin: Record<CategorySource, { text: string; title: string }> = {
  none: { text: "sense classificar", title: "Encara no te categoria" },
  merchant: { text: "comerç", title: "De la memoria de comerços d'aquest espai" },
  rule: { text: "regla", title: "L'ha posat una regla" },
  llm: { text: "model", title: "Ho proposa el model local; cal confirmar-ho" },
  user: { text: "tu", title: "Ho has decidit tu. No ho canviara res." },
};

/** Mastercard chip with the last 4 digits. Outside the alias button. */
function CardChip({ last4 }: { last4: string | null }): Html {
  if (!last4) return html`` as Html;
  return html`<span
    class="xip-targeta"
    aria-label="Targeta acabada en ${last4}"
    title="Targeta acabada en ${last4}"
  >
    <svg
      class="xip-targeta-icona"
      viewBox="0 0 38 24"
      width="22"
      height="14"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="10" fill="#eb001b" />
      <circle cx="26" cy="12" r="10" fill="#f79e1b" />
      <path
        d="M19 5.2a10 10 0 0 0 0 13.6 10 10 0 0 0 0-13.6z"
        fill="#ff5f00"
      />
    </svg>
    <span class="xip-targeta-digits">*${last4}</span>
  </span>` as Html;
}

export interface TableProps {
  code: string;
  page: TransactionsPage;
  groups: CategoryGroup[];
  filters: TransactionFilters;
  canEdit: boolean;
  /** Tags already used in the workspace, for the datalist of the add form. */
  knownTags?: string[];
}

/** One header per calendar day, then the rows of that day. */
function rowsByDay(props: TableProps): Html[] {
  const { code, page, groups, canEdit, knownTags = [] } = props;
  const rows: Html[] = [];
  let last = "";
  const span = canEdit ? 6 : 5;
  for (const transaction of page.items) {
    if (transaction.bookingDate !== last) {
      last = transaction.bookingDate;
      rows.push(
        html`<tr>
          <td colspan="${span}" data-etiqueta="Dia">
            ${DayHead({ label: dayHeader(transaction.bookingDate) })}
          </td>
        </tr>` as Html,
      );
    }
    rows.push(Row({ code, transaction, groups, canEdit, knownTags }));
  }
  return rows;
}

export function Table({
  code,
  page,
  groups,
  filters,
  canEdit,
  knownTags = [],
}: TableProps): Html {
  // `taula-carregant` is not decoration: it is the hook that makes the bulk
  // bar's `hx-indicator` dim the rows while the request is in flight. The
  // stylesheet had it and nobody was setting it.
  // The download lives inside the swapped piece so it follows the filters:
  // what you download is what you are looking at. All pages, not this one.
  const download =
    page.total > 0
      ? html`<p class="descarregues-linia">
          <a
            class="boto boto-discret"
            href="/e/${code}/moviments/moviments.csv${transactionFiltersToQuery({
              ...filters,
              pagina: 0,
            })}"
          >
            Descarrega en CSV
          </a>
        </p>`
      : "";

  return html`<div id="taula-moviments" class="taula-carregant">
    ${download}
    ${DataTable({
      // `taula-fitxes`: below 40rem each row is drawn as a card instead of a
      // row. The name of each column comes from the cell's `data-etiqueta`,
      // below.
      cssClass: "taula-moviments taula-fitxes",
      before: canEdit ? BulkBar({ code, groups, filters }) : "",
      columns: html`${
        canEdit
          ? html`<th class="tria">
            <input
              type="checkbox"
              aria-label="Tria'ls tots"
              onclick="document.querySelectorAll('#taula-moviments input[name=moviment]').forEach(function(c){c.checked=this.checked}.bind(this))"
            />
          </th>`
          : ""
      }
        <th>Data</th>
        <th>Concepte</th>
        <th>Comerç</th>
        <th>Categoria</th>
        <th class="dreta">Import</th>` as Html,
      rows: rowsByDay({ code, page, groups, filters, canEdit, knownTags }),
      empty: "Cap moviment encaixa amb aquests filtres.",
      footer: Pagination({
        page,
        steps: Steps({ code, filters, total: page.total }),
        summary: html` · suma ${money(page.totalAmount)}` as Html,
      }),
    })}
  </div>` as Html;
}

/**
 * The bulk selection bar.
 *
 * Only visible when some checkbox is ticked (`:has` in the CSS). The «select
 * all» checkbox lives in the table header, always visible.
 *
 * In the React application the selection was a list in the browser's memory,
 * and it survived filter and page changes: you could tick rows, paginate and
 * apply the category to transactions that were no longer visible. Here the
 * selection is the form's checkboxes and nothing else, so what gets applied
 * is always what is on screen.
 */
function BulkBar({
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
    ${Select({
      name: "category_id",
      id: "bloc-categoria",
      tag: "Posa'ls la categoria",
      groups,
      empty: "— tria una categoria —",
    })}

    <button
      type="button"
      class="boto"
      hx-post="/e/${code}/moviments/bloc${query}"
      hx-target="#taula-moviments"
      hx-swap="outerHTML"
      hx-include="#bloc-categoria, #taula-moviments input[name='moviment']:checked"
      hx-indicator="#taula-moviments, this"
      hx-disabled-elt="this"
    >
      ${Spinner()} Aplica-la als triats
    </button>

    <label class="camp camp-linia camp-estret">
      <span class="camp-etiqueta">Etiqueta</span>
      <input
        type="text"
        name="etiqueta_bloc"
        id="bloc-etiqueta"
        list="etiquetes-espai"
        maxlength="40"
        autocomplete="off"
        placeholder="casament…"
      />
    </label>
    <button
      type="button"
      class="boto boto-discret"
      hx-post="/e/${code}/moviments/bloc/etiquetes${query}"
      hx-target="#taula-moviments"
      hx-swap="outerHTML"
      hx-include="#bloc-etiqueta, #taula-moviments input[name='moviment']:checked"
      hx-indicator="#taula-moviments"
    >
      Posa l'etiqueta als triats
    </button>
  </div>` as Html;
}

function TagDatalist(tags: string[]): Html {
  if (tags.length === 0) return html`` as Html;
  return html`<datalist id="etiquetes-espai">
    ${tags.map((t) => html`<option value="${t}"></option>`)}
  </datalist>` as Html;
}

function Steps({
  code,
  filters,
  total,
}: {
  code: string;
  filters: TransactionFilters;
  total: number;
}): Html {
  const last = Math.max(0, Math.ceil(total / PER_PAGE) - 1);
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
  groups: CategoryGroup[];
  canEdit: boolean;
  knownTags?: string[];
}

function CategoryCell({ code, transaction, canEdit }: Omit<RowProps, "groups">): Html {
  const origin = Origin[transaction.categorySource];
  const chip = transaction.categoryName
    ? CategoryChip({
        name: transaction.categoryName,
        state: transaction.categorySource === "llm" ? "suggested" : "picked",
        icon: transaction.categorySource === "llm" ? "bulb" : undefined,
      })
    : CategoryChip({ name: "Sense categoria", state: "empty" });
  const comerç = transaction.merchantName ?? "";

  return html`
    ${
      canEdit
        ? html`<button
            type="button"
            class="menu-obre"
            data-obre-menu
            data-origen="moviment"
            data-codi="${code}"
            data-moviment="${String(transaction.id)}"
            data-comerc="${comerç}"
            data-categoria="${transaction.categoryId == null ? "" : String(transaction.categoryId)}"
            data-recorda="0"
            data-nota-si="S'aplica també als pendents sense categoria i als que arribin d'aquest comerç, dins d'aquest espai."
            data-nota-no="Sense marcar, només canvia aquest moviment."
          >
            ${chip}
          </button>`
        : chip
    }
    <span class="origen etiqueta etiqueta-suau" title="${origin.title}">${origin.text}</span>
    ${
      transaction.needsReview
        ? html`<span class="etiqueta" title="Cal que algu ho confirmi">per revisar</span>`
        : ""
    }
  ` as Html;
}

export function Row({ code, transaction, canEdit, knownTags = [] }: RowProps): Html {
  const base = `/e/${code}/moviments/${transaction.id}`;
  const negative = transaction.amount.startsWith("-");

  return html`<tr
    id="moviment-${transaction.id}"
    class="${transaction.isExcluded ? "exclos" : ""}"
  >
    ${
      canEdit
        ? html`<td class="tria" data-etiqueta="Tria">
          <input
            type="checkbox"
            name="moviment"
            value="${transaction.id}"
            aria-label="Tria el moviment de ${transaction.description}"
          />
        </td>`
        : ""
    }

    <td class="data" data-etiqueta="Data">
      ${
        canEdit
          ? html`<button
            type="button"
            class="data-banc"
            title="Canvia el mes en què compta als informes"
            hx-get="${base}/fragment/data-comptabilitat"
            hx-target="#moviment-${transaction.id}"
            hx-swap="outerHTML"
          >
            <time datetime="${transaction.bookingDate}">
              ${shortDate(transaction.bookingDate)}
            </time>
          </button>`
          : html`<time datetime="${transaction.bookingDate}">
            ${shortDate(transaction.bookingDate)}
          </time>`
      }
      ${
        transaction.reportingDate !== transaction.bookingDate
          ? html`<small
            class="text-suau"
            title="Als informes compta el ${shortDate(transaction.reportingDate)}"
            >compta:
            ${shortDate(transaction.reportingDate)}</small
          >`
          : ""
      }
      ${
        transaction.status === "pending"
          ? html`<span class="etiqueta etiqueta-suau" title="Encara no es definitiu">pendent</span>`
          : ""
      }
    </td>

    <td class="cel-concepte" data-etiqueta="Concepte">
      <div class="concepte-linia">
        ${
          canEdit
            ? html`<button
              type="button"
              class="concepte"
              title="${transaction.descriptionHint ?? "Canvia com es veu aquest concepte"}"
              hx-get="${base}/fragment/concepte"
              hx-target="#moviment-${transaction.id}"
              hx-swap="outerHTML"
            >
              ${transaction.description}
            </button>`
            : html`<span>${transaction.description}</span>`
        }
        ${CardChip({ last4: transaction.last4 })}
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          hx-get="${base}/fragment/detall"
          hx-target="#detall"
          hx-swap="innerHTML"
        >
          Detall
        </button>
        ${
          transaction.transferGroupId
            ? html`<span class="etiqueta etiqueta-suau" title="Traspas entre comptes propis"
              >traspas</span
            >`
            : transaction.operationType === "transferencia"
              ? html`<span class="etiqueta etiqueta-suau" title="Transferencia bancaria"
                >transferència</span
              >`
              : ""
        }
        ${
          transaction.seriesId !== null
            ? html`<a
              class="etiqueta"
              href="/e/${code}/previsio/recurrents"
              title="${transaction.seriesLabel ?? "Serie recurrent"}"
              >recurrent</a
            >`
            : ""
        }
        ${TransactionTags({
          code,
          transaction,
          canEdit,
          knownTags,
        })}
      </div>
      ${transaction.notes ? html`<small class="text-suau nota">${transaction.notes}</small>` : ""}
    </td>

    <td class="cel-comerc" data-etiqueta="Comerç">
      ${transaction.merchantName ?? html`<span class="text-suau">—</span>`}
    </td>

    <td class="cel-categoria" data-etiqueta="Categoria">
      ${CategoryCell({ code, transaction, canEdit })}
    </td>

    <td class="dreta ${negative ? "negatiu" : "positiu"}" data-etiqueta="Import">
      ${money(transaction.amount)}
    </td>
  </tr>` as Html;
}

/**
 * Inline tag chips next to the concept.
 *
 * Each add form belongs to its own row and does **not** share fields with the
 * bulk bar: otherwise HTMX would send everything and the last field would
 * shadow the first.
 */
function TransactionTags({
  code,
  transaction,
  canEdit,
}: {
  code: string;
  transaction: TransactionView;
  canEdit: boolean;
  knownTags: string[];
}): Html {
  const base = `/e/${code}/moviments/${transaction.id}`;
  const chips = transaction.tags.map((t) => {
    const href = `/e/${code}/etiquetes/${encodeURIComponent(t)}`;
    if (!canEdit) {
      return html`<a class="etiqueta etiqueta-dada" href="${href}">${t}</a>`;
    }
    return html`<form
      class="xapa-etiqueta"
      hx-post="${base}/etiquetes/treure"
      hx-target="#moviment-${transaction.id}"
      hx-swap="outerHTML"
    >
      <a class="etiqueta etiqueta-dada" href="${href}">${t}</a>
      <input type="hidden" name="etiqueta" value="${t}" />
      <button
        type="submit"
        class="boto-xapa"
        aria-label="Treu l'etiqueta ${t}"
        title="Treu l'etiqueta"
      >
        ×
      </button>
    </form>`;
  });

  const add = canEdit
    ? html`<form
        class="alta-etiqueta"
        hx-post="${base}/etiquetes"
        hx-target="#moviment-${transaction.id}"
        hx-swap="outerHTML"
      >
        <label class="visualment-ocult" for="nova-etiqueta-${transaction.id}">
          Afegeix una etiqueta
        </label>
        <input
          type="text"
          name="nova_etiqueta"
          id="nova-etiqueta-${transaction.id}"
          list="etiquetes-espai"
          maxlength="40"
          autocomplete="off"
          placeholder="+"
          aria-label="Afegeix una etiqueta a ${transaction.description}"
        />
      </form>`
    : "";

  if (chips.length === 0 && !canEdit) return html`` as Html;

  return html`<span class="etiquetes-moviment">${chips}${add}</span>` as Html;
}

/** The row turned into a field for typing an alias. */
export function ConceptRow({
  code,
  transaction,
}: {
  code: string;
  transaction: TransactionView;
}): Html {
  return html`<tr id="moviment-${transaction.id}" class="editant">
    <td colspan="7">
      <form
        class="linia"
        hx-post="/e/${code}/moviments/${transaction.id}/concepte"
        hx-target="#moviment-${transaction.id}"
        hx-swap="outerHTML"
      >
        <label class="camp camp-linia">
          <span class="camp-etiqueta">Com vols que es vegi</span>
          <input
            type="text"
            name="display_description"
            value="${transaction.isMasked ? transaction.description : ""}"
            maxlength="200"
            placeholder="${transaction.description}"
            title="${transaction.descriptionHint ?? ""}"
            autofocus
          />
          <small class="camp-ajuda">
            Si hi poses un text, amaga el concepte del banc i el comerç, i el
            moviment deixa de trobar-se cercant-los. Deixa-ho buit per tornar-ho
            a ensenyar.
          </small>
        </label>
        <button type="submit" class="boto">Desa</button>
        <button
          type="button"
          class="boto boto-discret"
          hx-get="/e/${code}/moviments/${transaction.id}/fragment/fila"
          hx-target="#moviment-${transaction.id}"
          hx-swap="outerHTML"
        >
          Cancel·la
        </button>
      </form>
    </td>
  </tr>` as Html;
}

/** The row turned into a field for the accounting date used in reports. */
export function ReportingDateRow({
  code,
  transaction,
}: {
  code: string;
  transaction: TransactionView;
}): Html {
  const bank = shortDate(transaction.bookingDate);
  return html`<tr id="moviment-${transaction.id}" class="editant">
    <td colspan="7">
      <form
        class="linia"
        hx-post="/e/${code}/moviments/${transaction.id}/data-comptabilitat"
        hx-target="#moviment-${transaction.id}"
        hx-swap="outerHTML"
      >
        <label class="camp camp-linia">
          <span class="camp-etiqueta">Data als informes</span>
          <input
            type="date"
            name="data_comptabilitat"
            value="${transaction.reportingDate}"
            autofocus
          />
          <small class="camp-ajuda">
            Al banc va entrar el ${bank}. Aquesta data és la que fan servir els
            informes i els gràfics. Deixa-ho buit per tornar a la regla
            automàtica (la nòmina dels dies 28–31 compta el mes següent).
          </small>
        </label>
        <button type="submit" class="boto">Desa</button>
        <button
          type="button"
          class="boto boto-discret"
          hx-get="/e/${code}/moviments/${transaction.id}/fragment/fila"
          hx-target="#moviment-${transaction.id}"
          hx-swap="outerHTML"
        >
          Cancel·la
        </button>
      </form>
    </td>
  </tr>` as Html;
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

export interface FilterBarProps {
  code: string;
  filters: TransactionFilters;
  accountList: { value: number; text: string }[];
  groups: CategoryGroup[];
  knownTags?: string[];
  knownCards?: string[];
}

export function FilterBar({
  code,
  filters,
  accountList,
  groups,
  knownTags = [],
  knownCards = [],
}: FilterBarProps): Html {
  return html`<form
    class="filtres superficie targeta"
    hx-get="/e/${code}/moviments/fragment/taula"
    hx-target="#taula-moviments"
    hx-swap="outerHTML"
    hx-trigger="change, keyup changed delay:300ms from:input[name='cerca'], keyup changed delay:300ms from:input[name='etiqueta']"
  >
    <label class="camp camp-linia">
      <span class="camp-etiqueta">Cerca</span>
      <input
        type="search"
        name="cerca"
        value="${filters.cerca}"
        placeholder="Concepte, comerç o nota"
        autocomplete="off"
      />
    </label>

    <label class="camp camp-linia camp-estret">
      <span class="camp-etiqueta">Des de</span>
      <input type="date" name="des" value="${filters.des ?? ""}" />
    </label>

    <label class="camp camp-linia camp-estret">
      <span class="camp-etiqueta">Fins a</span>
      <input type="date" name="fins" value="${filters.to ?? ""}" />
    </label>

    ${
      accountList.length > 1
        ? Select({
            name: "compte",
            tag: "Compte",
            value: filters.compte,
            options: accountList,
            empty: "— tots —",
          })
        : ""
    }

    ${Select({
      name: "categoria",
      tag: "Categoria",
      value: filters.categoria,
      groups,
      empty: "— totes —",
    })}

    <label class="camp camp-linia camp-estret">
      <span class="camp-etiqueta">Etiqueta</span>
      <input
        type="text"
        name="etiqueta"
        value="${filters.etiqueta ?? ""}"
        maxlength="40"
        list="etiquetes-espai"
        autocomplete="off"
        placeholder="casament…"
      />
    </label>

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
      tag: "Nomes sense classificar",
      marked: filters.sense_classificar,
    })}

    ${Checkbox({
      name: "revisio",
      value: "1",
      tag: "Nomes per revisar",
      marked: filters.revisio,
    })}

    ${Checkbox({
      name: "traspassos",
      value: "1",
      tag: "Inclou els traspassos",
      marked: filters.traspassos,
    })}

    ${TagDatalist(knownTags)}
  </form>` as Html;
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

/** The side panel for one movement. Not a page. */
export function Detail({
  code,
  transaction,
}: {
  code: string;
  transaction: TransactionView;
}): Html {
  return html`<div class="detall-cos">
    ${Merchant({
      title: transaction.description,
      meta: transaction.accountName ?? "",
    })}
    <p>${Amount(transaction.amount)}</p>
    ${
      transaction.categoryName
        ? CategoryChip({
            name: transaction.categoryName,
            state: transaction.categorySource === "llm" ? "suggested" : undefined,
            icon: transaction.categorySource === "llm" ? "bulb" : undefined,
          })
        : CategoryChip({ name: "Sense categoria", state: "empty" })
    }
    ${
      transaction.descriptionHint
        ? html`<p class="t-caption">${transaction.descriptionHint}</p>`
        : ""
    }
    <p class="t-caption">${shortDate(transaction.bookingDate)}</p>
    <p><a href="/e/${code}/moviments">Tanca</a></p>
  </div>` as Html;
}
