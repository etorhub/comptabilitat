/**
 * Alerts page.
 */

import { html } from "hono/html";

import { PageHead } from "../../components/ui.ts";
import type { Alert } from "../../db/schema/index.ts";
import type { Html } from "../../lib/html.ts";
import { FilterBar, AlertsList } from "./alerts.fragment.ts";
import type { AlertFilters } from "./alerts.schema.ts";

export interface AlertsPageProps {
  code: string;
  alertList: Alert[];
  filters: AlertFilters;
}

export function AlertsPage({ code, alertList, filters }: AlertsPageProps): Html {
  return html`
    ${PageHead({
      title: "Avisos",
      sub: "Els genera l'aplicació sola: un descobert previst, un consentiment a punt de caducar, un rebut que no ha arribat.",
    })}

    ${FilterBar({ code, filters })} ${AlertsList({ code, alertList, filters })}
  ` as Html;
}
