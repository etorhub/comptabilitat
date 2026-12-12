/**
 * Recurring series (schedules) page.
 */

import { html } from "hono/html";

import { PageHead, Tabs } from "../../components/ui.ts";
import type { Html } from "../../lib/html.ts";
import type { CategoryGroup } from "../../services/categories.ts";
import type { SeriesView } from "../../services/recurring-list.ts";
import { FilterBar, CreateForm, Table } from "./recurring.fragment.ts";
import type { RecurringFilters } from "./recurring.schema.ts";

export interface RecurringPageProps {
  code: string;
  proposals: SeriesView[];
  active: SeriesView[];
  filters: RecurringFilters;
  canEdit: boolean;
  groups: CategoryGroup[];
}

export function RecurringPage(props: RecurringPageProps): Html {
  const { code, proposals, active, filters, canEdit, groups } = props;

  return html`
    ${PageHead({
      title: "Previsió",
      sub: "Rebuts previstos. El sistema en proposa a partir de l'històric; cal acceptar-los abans que entrin a la previsió.",
    })}
    ${Tabs([
      { href: `/e/${code}/previsio`, label: "Saldo previst" },
      {
        href: `/e/${code}/previsio/recurrents`,
        label: "Recurrents",
        count: active.filter((series) => series.status === "active").length,
        active: true,
      },
    ])}

    ${
      canEdit
        ? html`<section class="superficie targeta">
          <h2>Afegeix un recurrent</h2>
          ${CreateForm({ code, groups })}
        </section>`
        : ""
    }

    <section class="superficie targeta">
      <h2>Propostes</h2>
      ${Table({
        code,
        series: proposals,
        canEdit,
        containerId: "taula-recurrents-propostes",
        areProposals: true,
        empty:
          "No hi ha cap proposta nova. Quan hi hagi tres aparicions regulars d'un mateix concepte categoritzat, apareixeran aqui.",
      })}
    </section>

    <section class="superficie targeta">
      <h2>Confirmats</h2>
      ${FilterBar({ code, filters })}
      ${Table({
        code,
        series: active,
        canEdit,
        containerId: "taula-recurrents-actives",
        empty:
          "Encara no hi ha cap rebut confirmat. Confirma una proposta de dalt o afegeix-ne un a ma.",
      })}
    </section>
  ` as Html;
}
