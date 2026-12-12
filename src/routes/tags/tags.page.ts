/**
 * Pages of the tags resource.
 */

import { html } from "hono/html";

import type { Html } from "../../lib/html.ts";
import {
  CategoryMenu,
  DetailPlaceholder,
  TagDatalist,
} from "../transactions/transactions.fragment.ts";
import type { CatalogCategory } from "../../services/review-group.ts";
import type { TagSummary } from "../../services/tags.ts";
import type { TransactionsPage } from "../../services/transactions.ts";
import { DetailHeader, TagsList, DetailTable } from "./tags.fragment.ts";
import type { TagDetailQuery } from "./tags.schema.ts";

export function TagsPage({
  code,
  tags,
  canEdit,
}: {
  code: string;
  tags: TagSummary[];
  canEdit: boolean;
}): Html {
  return html`
    <header class="capçalera">
      <h1>Etiquetes</h1>
      <p class="text-suau">
        Conceptes transversals (casament, projecteX…) mes enlla de les
        categories. S'afegeixen des dels moviments.
      </p>
    </header>

    ${TagsList({ code, tags, canEdit })}
  ` as Html;
}

export function TagDetailPage({
  code,
  summary,
  page,
  canEdit,
  query,
  knownTags,
  menu,
}: {
  code: string;
  summary: TagSummary;
  page: TransactionsPage;
  canEdit: boolean;
  query: TagDetailQuery;
  knownTags: string[];
  menu: { catalog: CatalogCategory[]; recents: CatalogCategory[] };
}): Html {
  return html`
    ${DetailHeader({ code, summary, canEdit })}
    <div class="moviments-cos">
      <div>${DetailTable({ code, name: summary.name, page, canEdit, query })}</div>
      <aside id="detall" class="card card-pad detall" aria-label="Detall del moviment">
        ${DetailPlaceholder()}
      </aside>
    </div>
    ${TagDatalist(knownTags)}
    ${CategoryMenu(menu)}
  ` as Html;
}
