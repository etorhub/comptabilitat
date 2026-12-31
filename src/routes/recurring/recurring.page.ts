/**
 * Recurring series (schedules) page.
 */

import { html } from "hono/html";

import { Button, PageHead, Tabs } from "../../components/ui.ts";
import type { MoneyString } from "../../lib/money.ts";
import type { Html } from "../../lib/html.ts";
import type { CategoryGroup } from "../../services/categories.ts";
import type { SeriesHistory, SeriesView } from "../../services/recurring-list.ts";
import { Candidates, Confirmed, CreateForm, Detail, Summary } from "./recurring.fragment.ts";

export interface RecurringPageProps {
  code: string;
  proposals: SeriesView[];
  active: SeriesView[];
  discarded: SeriesView[];
  histories: Map<number, SeriesHistory>;
  utilities: Map<number, MoneyString>;
  selected: SeriesView | null;
  canEdit: boolean;
  groups: CategoryGroup[];
}

export function RecurringPage(props: RecurringPageProps): Html {
  const { code, proposals, active, discarded, histories, selected, canEdit, groups } = props;

  return html`
    ${PageHead({
      title: "Previsió",
      actions: Button({
        label: "Veure el saldo previst",
        icon: "arrow-right",
        variant: "ghost",
        size: "sm",
        href: `/e/${code}/previsio`,
      }),
    })}
    ${Tabs([
      { href: `/e/${code}/previsio`, label: "Saldo previst" },
      {
        href: `/e/${code}/previsio/recurrents`,
        label: "Recurrents",
        count: active.length,
        active: true,
      },
    ])}
    ${Summary({ series: active })}
    ${Candidates({ code, series: proposals, histories, canEdit })}

    <div class="rc-layout">
      <section class="card rc-list" aria-label="Recurrents confirmats">
        <div class="card-head">
          <h2 class="t-h2">Confirmats</h2>
          ${
            canEdit
              ? html`<details class="rc-new">
                <summary class="btn btn-sm">Afegeix-ne un</summary>
                <div class="rc-new-form">${CreateForm({ code, groups })}</div>
              </details>`
              : ""
          }
        </div>
        ${Confirmed({
          code,
          series: active,
          discarded,
          histories,
          utilities: props.utilities,
          canEdit,
          selected: selected?.id ?? null,
        })}
      </section>
      ${Detail({
        code,
        series: selected,
        history: selected
          ? (histories.get(selected.id) ?? { charges: [], usualDay: null })
          : { charges: [], usualDay: null },
        canEdit,
      })}
    </div>
  ` as Html;
}
