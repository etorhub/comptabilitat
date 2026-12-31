/**
 * Subministraments routes. Every member reads; "Pot editar" types the
 * consumption and decides what is followed.
 */

import { Hono, type Context } from "hono";
import type { z } from "zod/v4";

import { zodErrors } from "../../components/form.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import {
  AppError,
  clearToast,
  fragment,
  idFromRoute,
  page,
  redirect,
  withOob,
} from "../../lib/http.ts";
import type { Html } from "../../lib/html.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import {
  billOf,
  follow,
  followable,
  followedUtilities,
  followedUtility,
  saveReading,
  setAlertPct,
  setOneOff,
  shownBills,
  unfollow,
} from "../../services/utilities.ts";
import { checkUtilities } from "../../services/utility-alerts.ts";
import type { Bill } from "../../services/utility-rules.ts";
import {
  BillResult,
  BillRow,
  ChartsCard,
  Chooser,
  Progress,
  ReasonsCard,
  type BillView,
  type ChooserProps,
  type Typed,
  type UtilityProps,
} from "./utilities.fragment.ts";
import {
  BillPage,
  BillsPage,
  ChooserPage,
  OverviewPage,
  UtilityPage,
} from "./utilities.page.ts";
import {
  alertSchema,
  billsSchema,
  followSchema,
  oneOffSchema,
  readingSchema,
} from "./utilities.schema.ts";

export const utilitiesRoutes = new Hono();

const isEditor = (c: Context) => roleAtLeast(currentRole(c), "editor");
const typedText = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** For what is chosen and not typed: no form of ours sends anything else. */
function valid<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AppError("Aquesta opció no és vàlida", 422);
  return parsed.data;
}

const show = async (c: Context, title: string, content: Html) =>
  page(c, await workspacePage(c, title, content, { legacy: false }));

/** The utility of the URL, for any route under it. */
async function current(c: Context): Promise<UtilityProps> {
  const { id, code } = currentWorkspace(c);
  const categoryId = idFromRoute(c.req.param("id"), "Aquest subministrament no existeix");
  const today = todayLocal();
  const utility = await followedUtility(id, categoryId, today);
  return { code, canEdit: isEditor(c), utility, today };
}

const billId = (c: Context) =>
  idFromRoute(c.req.param("factura"), "Aquesta factura no existeix");

utilitiesRoutes.get("/", async (c) => {
  const { id, code } = currentWorkspace(c);
  const today = todayLocal();
  const utilities = await followedUtilities(id, today);
  return show(
    c,
    "Subministraments",
    OverviewPage({ code, canEdit: isEditor(c), utilities, today }),
  );
});

// --- What is followed ------------------------------------------------------

async function chooser(
  c: Context,
  failed: Pick<ChooserProps, "values" | "errors"> = {},
): Promise<ChooserProps> {
  const { id, code } = currentWorkspace(c);
  const utilities = await followedUtilities(id, todayLocal());
  return { code, utilities, categories: await followable(id, utilities), ...failed };
}

utilitiesRoutes.get("/tria", async (c) => {
  if (!isEditor(c)) return redirect(c, `/e/${currentWorkspace(c).code}/subministraments`);
  return show(c, "Tria què segueixes", ChooserPage(await chooser(c)));
});

utilitiesRoutes.post("/tria", requireEditor, async (c) => {
  const body = await c.req.parseBody();
  const parsed = followSchema.safeParse(body);
  if (!parsed.success) {
    const values = { categoria: typedText(body.categoria), unitat: typedText(body.unitat) };
    const failed = await chooser(c, { values, errors: zodErrors(parsed.error) });
    return fragment(c, await withOob(Chooser(failed), clearToast()), 422);
  }
  await follow(currentWorkspace(c).id, parsed.data.categoria, parsed.data.unitat);
  return fragment(c, await withOob(Chooser(await chooser(c)), clearToast()));
});

utilitiesRoutes.post("/:id/deixa", requireEditor, async (c) => {
  const { utility } = await current(c);
  await unfollow(currentWorkspace(c).id, utility.categoryId);
  await checkUtilities(currentWorkspace(c).id);
  return fragment(c, await withOob(Chooser(await chooser(c)), clearToast()));
});

// --- One of them -----------------------------------------------------------

utilitiesRoutes.get("/:id", async (c) => {
  const props = await current(c);
  return show(c, props.utility.name, UtilityPage(props));
});

utilitiesRoutes.post("/:id/avis", requireEditor, async (c) => {
  const { utility } = await current(c);
  const { avis } = valid(alertSchema, await c.req.parseBody());
  await setAlertPct(currentWorkspace(c).id, utility.categoryId, avis);
  await checkUtilities(currentWorkspace(c).id);
  return redirect(c, `/e/${currentWorkspace(c).code}/subministraments/${utility.categoryId}`);
});

utilitiesRoutes.get("/:id/consums", async (c) => {
  const props = await current(c);
  const { mostra } = billsSchema.parse(c.req.query());
  const onlyMissing = mostra === "sense" && props.utility.unit !== null;
  return show(c, `Consums · ${props.utility.name}`, BillsPage({ ...props, onlyMissing }));
});

// --- One bill --------------------------------------------------------------

interface Attempt {
  saved: boolean;
  bill: Bill;
  typed: Typed;
  view: BillView;
  goOn: boolean;
}

/** What the three ways of writing a consumption have in common. */
async function write(c: Context, props: UtilityProps): Promise<Attempt> {
  const bill = billOf(props.utility, billId(c));
  const body = await c.req.parseBody();
  const typed: Typed = { consum: typedText(body.consum), energia: typedText(body.energia) };
  const refused = {
    saved: false,
    bill,
    view: body.vista === "detall" ? "detall" : "consums",
    goOn: false,
  } as const;
  const parsed = readingSchema(bill.amount).safeParse(body);
  if (!parsed.success) {
    return { ...refused, typed: { ...typed, errors: zodErrors(parsed.error) } };
  }
  const { consum, energia, confirmat, vista, despres } = parsed.data;
  const result = await saveReading(
    props.utility,
    bill.id,
    { quantity: consum, energy: energia },
    confirmat === "1",
  );
  if (result.state === "doubt") {
    return { ...refused, typed: { ...typed, doubt: result.doubt } };
  }
  return {
    saved: true,
    bill: result.bill,
    typed: { saved: true },
    view: vista,
    goOn: despres === "seguent",
  };
}

/** The rest of the page that a consumption changes. */
async function around(c: Context, view: BillView): Promise<Html[]> {
  const fresh = await current(c);
  return view === "detall"
    ? [ChartsCard(fresh, true), ReasonsCard(fresh, true)]
    : [Progress(fresh, true)];
}

/** A box of the table: only its last cell changes, so the typing goes on. */
utilitiesRoutes.post("/:id/factures/:factura/consum", requireEditor, async (c) => {
  const props = await current(c);
  const { saved, bill, typed, view } = await write(c, props);
  const cell = BillResult({ ...props, view }, bill, typed);
  if (!saved) return fragment(c, await withOob(cell, clearToast()), 422);
  return fragment(c, await withOob(cell, ...(await around(c, view)), clearToast()));
});

/** The answer to the question: the row is drawn again with what was settled. */
utilitiesRoutes.post("/:id/factures/:factura/fila", requireEditor, async (c) => {
  const props = await current(c);
  const { saved, bill, typed, view } = await write(c, props);
  const row = BillRow({ ...props, view }, bill, typed);
  if (!saved) return fragment(c, await withOob(row, clearToast()), 422);
  return fragment(c, await withOob(row, ...(await around(c, view)), clearToast()));
});

utilitiesRoutes.get("/:id/factures/:factura", async (c) => {
  const props = await current(c);
  const bill = billOf(props.utility, billId(c));
  if (!props.canEdit) {
    const { code, utility } = props;
    return redirect(c, `/e/${code}/subministraments/${utility.categoryId}/consums`);
  }
  return show(c, "Factura", BillPage({ ...props, bill }));
});

utilitiesRoutes.post("/:id/factures/:factura", requireEditor, async (c) => {
  const props = await current(c);
  const attempt = await write(c, props);
  const { bill, typed } = attempt;
  if (!attempt.saved) {
    return fragment(c, await withOob(BillPage({ ...props, bill, typed }), clearToast()), 422);
  }
  const { code, utility, today } = props;
  const base = `/e/${code}/subministraments/${utility.categoryId}`;
  const next = shownBills(utility, today).find((other) => other.day < bill.day);
  return redirect(c, attempt.goOn && next ? `${base}/factures/${next.id}` : `${base}/consums`);
});

utilitiesRoutes.post("/:id/factures/:factura/puntual", requireEditor, async (c) => {
  const { code, utility } = await current(c);
  const { puntual, torna } = valid(oneOffSchema, await c.req.parseBody());
  await setOneOff(utility, billId(c), puntual);
  await checkUtilities(currentWorkspace(c).id);
  const base = `/e/${code}/subministraments`;
  return redirect(c, torna === "inici" ? base : `${base}/${utility.categoryId}`);
});
