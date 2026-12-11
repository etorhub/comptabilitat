/**
 * Transactions page.
 *
 * Three views of the same resource, chosen with `?vista=`: tots, revisar,
 * transferències. The detail of one movement opens in `#detall`, not a page.
 */

import { html, raw } from "hono/html";

import { PageHead, Tabs } from "../../components/ui.ts";
import type { Html } from "../../lib/html.ts";
import type { CategoryGroup } from "../../services/categories.ts";
import type { ReviewItem, TransactionsPage as Page } from "../../services/transactions.ts";
import { FilterBar, ReviewQueue, Table } from "./transactions.fragment.ts";
import { hasActiveFilters, type TransactionFilters } from "./transactions.schema.ts";

export type MovimentsVista = "tots" | "revisar" | "transferencies";

export interface TransactionsPageProps {
  code: string;
  page: Page;
  groups: CategoryGroup[];
  accountList: { value: number; text: string }[];
  filters: TransactionFilters;
  canEdit: boolean;
  knownTags?: string[];
  knownCards?: string[];
  vista?: MovimentsVista;
  toReview?: number;
  /** The sidebar's Cerca entry arrives as `?cerca=` with an empty value. */
  openSearch?: boolean;
}

function movimentsTabs(code: string, vista: MovimentsVista, toReview: number) {
  return Tabs([
    { href: `/e/${code}/moviments`, label: "Tots", active: vista === "tots" },
    {
      href: `/e/${code}/moviments?vista=revisar`,
      label: "Per revisar",
      active: vista === "revisar",
      ...(toReview > 0 ? { count: toReview } : {}),
    },
    {
      href: `/e/${code}/moviments?vista=transferencies`,
      label: "Transferències",
      active: vista === "transferencies",
    },
  ]);
}

export function TransactionsPage(props: TransactionsPageProps): Html {
  const {
    code,
    page,
    groups,
    accountList,
    filters,
    canEdit,
    knownTags = [],
    knownCards = [],
    vista = "tots",
    toReview = 0,
    openSearch = false,
  } = props;
  const searchOpen = hasActiveFilters(filters) || openSearch;

  return html`
    ${PageHead({
      title: "Moviments",
      sub:
        vista === "transferencies"
          ? "Moviments entre comptes, propis o no."
          : "El que ha entrat i el que ha sortit.",
    })}
    ${movimentsTabs(code, vista, toReview)}
    <div class="moviments-cos">
      <div>
        <input
          type="checkbox"
          id="cerca-oberta"
          class="toggle-cerca visualment-ocult"
          ${searchOpen ? raw("checked") : ""}
        />
        ${FilterBar({ code, filters, accountList, groups, knownTags, knownCards })}
        ${Table({ code, page, groups, filters, canEdit, knownTags })}
      </div>
      <aside id="detall" class="card card-pad detall" aria-label="Detall del moviment">
        <p class="page-sub">Tria un moviment per veure'n el detall.</p>
      </aside>
    </div>
  ` as Html;
}

export interface ReviewPageProps {
  code: string;
  items: ReviewItem[];
  groups: CategoryGroup[];
  total: number;
}

export function ReviewPage({ code, items, groups, total }: ReviewPageProps): Html {
  const merchants = new Set(
    items.map((item) => item.transaction.merchantName ?? item.transaction.description),
  ).size;
  return html`
    ${PageHead({
      title: "Moviments",
      sub: "El model local proposa i tu decideixes. El que confirmis s'aplica a tot el comerç d'aquest espai.",
    })}
    ${movimentsTabs(code, "revisar", total)}
    <p class="t-h2">
      ${String(total)} ${total === 1 ? "moviment" : "moviments"} de ${String(merchants)}
      ${merchants === 1 ? "comerç espera" : "comerços esperen"} categoria.
    </p>
    ${ReviewQueue({ code, items, groups, total })}
  ` as Html;
}
