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
import type { CatalogCategory, ReviewGroup } from "../../services/review-group.ts";
import type { TransactionsPage as Page } from "../../services/transactions.ts";
import { CategoryMenu, FilterBar, ReviewRegion, Table } from "./transactions.fragment.ts";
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
  menu?: { catalog: CatalogCategory[]; recents: CatalogCategory[] };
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
    ${props.menu ? CategoryMenu(props.menu) : ""}
  ` as Html;
}

export function reviewUrl(code: string, fets: number): string {
  const query = new URLSearchParams({ vista: "revisar" });
  if (fets > 0) query.set("fets", String(fets));
  return `/e/${code}/moviments?${query.toString()}`;
}

export interface ReviewPageProps {
  code: string;
  espai: string;
  groups: ReviewGroup[];
  fets: number;
  canEdit: boolean;
  others: string[];
  /** Pending moviments, for the tab count. Not the number of comerços. */
  toReview: number;
  menu: { catalog: CatalogCategory[]; recents: CatalogCategory[] };
}

export function ReviewPage(props: ReviewPageProps): Html {
  return html`
    ${PageHead({ title: "Moviments" })}
    ${movimentsTabs(props.code, "revisar", props.toReview)}
    ${ReviewRegion(props)}
    ${CategoryMenu(props.menu)}
  ` as Html;
}
