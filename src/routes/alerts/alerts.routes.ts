/**
 * Alert routes.
 *
 * Every member of the espai reads this page. Any answer, dismissing included,
 * needs the editor role: an alert belongs to the espai, so putting it away
 * puts it away for everybody.
 *
 * Nothing here sends mail, and nothing here clears `notifiedAt`.
 */

import { Hono, type Context } from "hono";

import { AlertCounter } from "../../components/layout.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { config, smtpConfigured } from "../../lib/config.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import { onDay } from "../../lib/format.ts";
import {
  AppError,
  clearToast,
  fragment,
  idFromRoute,
  page,
  redirect,
  toast,
  withOob,
} from "../../lib/http.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import {
  acceptNewAmount,
  alertInWorkspace,
  arrivalCandidates,
  billArrived,
  countPending,
  dismissAlert,
  dismissMissing,
  inbox,
  inboxItem,
  keepAmount,
  markRead,
  missingSeriesId,
  resolvedThisWeek,
  waitForBill,
} from "../../services/alert-inbox.ts";
import { countNewAlerts } from "../../services/counters.ts";
import { recipientsOf } from "../../services/notify.ts";
import { dismissSeries } from "../../services/recurring.ts";
import { spikeIsOneOff, utilityOfAlert } from "../../services/utility-alerts.ts";
import { Inbox, MissingRow, type InboxProps } from "./alerts.fragment.ts";
import { AlertsPage } from "./alerts.page.ts";
import { alertFiltersSchema, arrivalSchema } from "./alerts.schema.ts";

export const alertsRoutes = new Hono();

const LIMIT = 100;

const canEdit = (c: Context) => roleAtLeast(currentRole(c), "editor");

async function view(c: Context): Promise<InboxProps> {
  const workspace = currentWorkspace(c);
  const filters = alertFiltersSchema.parse(c.req.query());
  const [alertList, pending, resolved] = await Promise.all([
    inbox(workspace.id, filters.vista, LIMIT),
    countPending(workspace.id),
    resolvedThisWeek(workspace.id),
  ]);
  return {
    workspace,
    filters,
    alertList,
    pending,
    resolved,
    canEdit: canEdit(c),
    canConfigure: roleAtLeast(currentRole(c), "admin"),
    schedule: {
      hour: config.notifyCronHour,
      recipients: recipientsOf(workspace.alertRecipients).length,
      general: workspace.alertRecipients.length === 0,
      canSend: smtpConfigured(),
    },
  };
}

/** After an answer: the inbox, the sidebar's count, and what was done. */
async function answered(c: Context, message?: string) {
  return fragment(
    c,
    await withOob(
      Inbox(await view(c)),
      AlertCounter(await countNewAlerts(currentWorkspace(c).id), true),
      message === undefined ? clearToast() : toast(message, "success"),
    ),
  );
}

function alertFromRoute(c: Context) {
  const id = idFromRoute(c.req.param("id"), "Aquest avís no existeix");
  return alertInWorkspace(id, currentWorkspace(c).id);
}

// --- Page ------------------------------------------------------------------

alertsRoutes.get("/", async (c) =>
  page(c, await workspacePage(c, "Avisos", AlertsPage(await view(c)), { legacy: false })),
);

// --- Fragments -------------------------------------------------------------

alertsRoutes.get("/:id/fragment/fila", async (c) => {
  const workspace = currentWorkspace(c);
  const item = await inboxItem(await alertFromRoute(c));
  return fragment(c, MissingRow({ code: workspace.code, item, canEdit: canEdit(c) }));
});

alertsRoutes.get("/:id/fragment/arribat", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const alert = await alertFromRoute(c);
  const candidates = await arrivalCandidates(alert, workspace.id);
  const item = await inboxItem(alert);
  return fragment(c, MissingRow({ code: workspace.code, item, canEdit: true, candidates }));
});

// --- Any alert -------------------------------------------------------------

/** Opening it is reading it. */
alertsRoutes.post("/:id/obre", async (c) => {
  const alert = await alertFromRoute(c);
  await markRead(alert);
  const base = `/e/${currentWorkspace(c).code}`;
  const utility = utilityOfAlert(alert);
  return redirect(
    c,
    utility === null ? `${base}/previsio` : `${base}/subministraments/${utility}`,
  );
});

// Before `/:id/descarta`, which would take it for an id.
alertsRoutes.post("/no-arribats/descarta", requireEditor, async (c) => {
  await dismissMissing(currentWorkspace(c).id);
  return answered(c);
});

alertsRoutes.post("/:id/descarta", requireEditor, async (c) => {
  await dismissAlert(await alertFromRoute(c));
  return answered(c);
});

// --- A changed amount ------------------------------------------------------

alertsRoutes.post("/:id/import-nou", requireEditor, async (c) => {
  await acceptNewAmount(await alertFromRoute(c), currentWorkspace(c).id);
  return answered(c, "La previsió ja compta amb el nou import");
});

alertsRoutes.post("/:id/puntual", requireEditor, async (c) => {
  const alert = await alertFromRoute(c);
  if (alert.type === "utility_spike") {
    await spikeIsOneOff(alert, currentWorkspace(c).id);
    return answered(c, "Aquesta factura no comptarà per preveure les següents");
  }
  await keepAmount(alert, currentWorkspace(c).id);
  return answered(c, "L'import habitual es queda com estava");
});

// --- Missing bills ---------------------------------------------------------

alertsRoutes.post("/:id/arribat", requireEditor, async (c) => {
  const parsed = arrivalSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) throw new AppError("Tria quin moviment és", 422);
  await billArrived(await alertFromRoute(c), currentWorkspace(c).id, parsed.data.moviment);
  return answered(c, "Fet. El proper ja s'espera a partir d'aquest");
});

alertsRoutes.post("/:id/espera", requireEditor, async (c) => {
  const until = await waitForBill(await alertFromRoute(c), currentWorkspace(c).id);
  return answered(c, `Si no arriba, tornarà a sortir ${onDay(until)}`);
});

alertsRoutes.post("/:id/no-recurrent", requireEditor, async (c) => {
  await dismissSeries(await missingSeriesId(await alertFromRoute(c), currentWorkspace(c).id));
  return answered(c, "Ja no s'espera ni surt a la previsió");
});
