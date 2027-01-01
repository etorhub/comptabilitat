/**
 * Routes of the recurring series (schedules).
 */

import { Hono, type Context } from "hono";

import { zodErrors } from "../../components/form.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import {
  ConflictError,
  fragment,
  idFromRoute,
  moved,
  page,
  pushUrl,
  toast,
  withOob,
} from "../../lib/http.ts";
import { money, toMoneyString } from "../../lib/money.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import { categoryOptions } from "../../services/categories.ts";
import {
  confirmSeries,
  createSeriesManual,
  dismissSeries,
  followAll,
  followByAmount,
  isContribution,
  restoreSeries,
  setSeriesInForecast,
  updateSeriesAmount,
  updateSeriesSettings,
} from "../../services/recurring.ts";
import {
  listSeries,
  seriesHistories,
  seriesInWorkspace,
  type SeriesHistory,
  type SeriesView,
} from "../../services/recurring-list.ts";
import {
  createSeriesFromBill,
  pickedBill,
  searchBills,
} from "../../services/recurring-pick.ts";
import { parseQuery } from "../../services/search-query.ts";
import { searchVocabulary } from "../../services/search.ts";
import { followedUtilities } from "../../services/utilities.ts";
import { todayLocal } from "../../lib/time.ts";
import { filtersOfQuery, listFilters } from "../transactions/transactions.schema.ts";
import {
  Candidates,
  Confirmed,
  CreateForm,
  Detail,
  FoundBills,
  Summary,
} from "./recurring.fragment.ts";
import { RecurringPage } from "./recurring.page.ts";
import {
  createSeriesSchema,
  followSchema,
  forecastSwitchSchema,
  pickedSchema,
  pickSearchSchema,
  selectedSchema,
  settingsSchema,
  updateAmountSchema,
} from "./recurring.schema.ts";

export const recurringRoutes = new Hono();

const NO_HISTORY: SeriesHistory = { charges: [], usualDay: null };

/** Everything the screen shows, read once, with the panel's series if it is still confirmed. */
async function load(ledgerId: number, selectedId: number | undefined) {
  const [proposals, active, discarded, followed] = await Promise.all([
    listSeries(ledgerId, { statuses: ["suggested"] }),
    listSeries(ledgerId, { statuses: ["active"] }),
    listSeries(ledgerId, { statuses: ["dismissed"] }),
    followedUtilities(ledgerId, todayLocal()),
  ]);
  const histories = await seriesHistories(ledgerId, [...proposals, ...active]);
  const selected: SeriesView | null = active.find((item) => item.id === selectedId) ?? null;
  const utilities = new Map(
    followed.flatMap(({ categoryId, coming: [next] }) =>
      next ? [[categoryId, next.amount] as const] : [],
    ),
  );
  return { proposals, active, discarded, histories, selected, utilities };
}

/**
 * The pieces a change can touch, drawn out of band. A mutation that leaves the
 * panel's series (dismissed) closes the panel and the address follows.
 */
async function redraw(
  c: Context,
  ledgerId: number,
  code: string,
  selectedId: number | undefined,
  only: ("summary" | "candidates" | "confirmed" | "detail")[] = [
    "summary",
    "candidates",
    "confirmed",
    "detail",
  ],
  discardedOpen = false,
) {
  const { proposals, active, discarded, histories, selected, utilities } = await load(
    ledgerId,
    selectedId,
  );
  const canEdit = roleAtLeast(currentRole(c), "editor");
  if (selectedId !== undefined && selected === null)
    pushUrl(c, `/e/${code}/previsio/recurrents`);

  const parts = {
    summary: Summary({ series: active, oob: true }),
    candidates: Candidates({ code, series: proposals, histories, canEdit, oob: true }),
    confirmed: Confirmed({
      code,
      series: active,
      discarded,
      discardedOpen,
      histories,
      utilities,
      canEdit,
      selected: selected?.id ?? null,
      oob: true,
    }),
    detail: Detail({
      code,
      series: selected,
      history: selected ? (histories.get(selected.id) ?? NO_HISTORY) : NO_HISTORY,
      canEdit,
      oob: true,
    }),
  };
  return only.map((name) => parts[name]);
}

async function selectedFrom(c: Context): Promise<number | undefined> {
  const body = await c.req.parseBody();
  return selectedSchema.parse({ serie: body.serie }).serie;
}

recurringRoutes.get("/", async (c) => {
  const workspace = currentWorkspace(c);
  if (!c.req.path.includes("/previsio/recurrents")) {
    return moved(c, `/e/${workspace.code}/previsio/recurrents`);
  }
  const { serie } = selectedSchema.parse(c.req.query());
  const canEdit = roleAtLeast(currentRole(c), "editor");
  const [data, groups] = await Promise.all([
    load(workspace.id, serie),
    canEdit ? categoryOptions(workspace.id) : Promise.resolve([]),
  ]);

  return page(
    c,
    await workspacePage(
      c,
      "Recurrents",
      RecurringPage({ code: workspace.code, ...data, canEdit, groups }),
      { legacy: false },
    ),
  );
});

recurringRoutes.get("/fragment/detall", async (c) => {
  const workspace = currentWorkspace(c);
  pushUrl(c, `/e/${workspace.code}/previsio/recurrents`);
  return fragment(
    c,
    await withOob(
      ...(await redraw(c, workspace.id, workspace.code, undefined, ["confirmed", "detail"])),
    ),
  );
});

recurringRoutes.get("/:id/fragment/detall", async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  await seriesInWorkspace(id, workspace.id);
  pushUrl(c, `/e/${workspace.code}/previsio/recurrents?serie=${id}`);
  return fragment(
    c,
    await withOob(
      ...(await redraw(c, workspace.id, workspace.code, id, ["confirmed", "detail"])),
    ),
  );
});

const FOUND = 8;

/** The search of "Afegeix-ne un". It understands what Cerca does. */
recurringRoutes.get("/fragment/cerca", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const { q } = pickSearchSchema.parse(c.req.query());
  const today = todayLocal();
  const bills =
    q === ""
      ? []
      : await searchBills(
          workspace.id,
          listFilters(
            filtersOfQuery(parseQuery(q, await searchVocabulary(workspace.id), today)),
            today,
          ),
          FOUND,
        );
  return fragment(c, FoundBills({ code: workspace.code, query: q, bills }));
});

/** The panel of "Afegeix-ne un", empty or filled from a movement. */
recurringRoutes.get("/fragment/nou", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const { moviment } = pickedSchema.parse(c.req.query());
  const [groups, picked] = await Promise.all([
    categoryOptions(workspace.id),
    moviment === undefined ? null : pickedBill(workspace.id, moviment),
  ]);
  return fragment(c, CreateForm({ code: workspace.code, groups, picked }));
});

recurringRoutes.post("/", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const body = await c.req.parseBody();
  const parsed = createSeriesSchema.safeParse(body);
  const { moviment } = pickedSchema.parse(body);
  const follow = followSchema.safeParse(body).data?.segueix;
  const [groups, picked] = await Promise.all([
    categoryOptions(workspace.id),
    moviment === undefined ? null : pickedBill(workspace.id, moviment),
  ]);

  if (!parsed.success) {
    return fragment(
      c,
      await withOob(
        CreateForm({
          code: workspace.code,
          groups,
          picked,
          follow,
          values: {
            label: typeof body.label === "string" ? body.label : "",
            category_id:
              typeof body.category_id === "string" && body.category_id !== ""
                ? Number(body.category_id)
                : undefined,
            cadence: typeof body.cadence === "string" ? (body.cadence as never) : undefined,
            amount: typeof body.amount === "string" ? body.amount : "",
            sentit: body.sentit === "in" ? "in" : "out",
            next_expected_date:
              typeof body.next_expected_date === "string" ? body.next_expected_date : undefined,
          },
          errors: zodErrors(parsed.error),
        }),
        toast("Revisa el formulari", "error"),
      ),
      422,
    );
  }

  const data = parsed.data;
  const series = {
    label: data.label,
    categoryId: data.category_id,
    cadence: data.cadence,
    nextExpectedDate: data.next_expected_date,
  };
  if (picked === null) {
    const signed = data.sentit === "out" ? money(data.amount).negated() : money(data.amount);
    await createSeriesManual(workspace.id, {
      ...series,
      expectedAmount: toMoneyString(signed),
    });
  } else {
    await createSeriesFromBill(workspace.id, picked, {
      ...series,
      amount: data.amount,
      follow,
    });
  }

  return fragment(
    c,
    await withOob(
      CreateForm({ code: workspace.code, groups }),
      ...(await redraw(c, workspace.id, workspace.code, undefined, [
        "summary",
        "candidates",
        "confirmed",
      ])),
      toast(`S'ha afegit «${data.label}»`, "success"),
    ),
  );
});

recurringRoutes.post("/:id/previsio", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  const series = await seriesInWorkspace(id, workspace.id);
  if (series.status !== "active") {
    throw new ConflictError("Només es pot canviar la previsió d'una sèrie activa");
  }
  const body = await c.req.parseBody();
  const { inclou } = forecastSwitchSchema.parse(body);
  await setSeriesInForecast(id, inclou === "1");

  return fragment(
    c,
    await withOob(
      ...(await redraw(c, workspace.id, workspace.code, selectedSchema.parse(body).serie)),
    ),
  );
});

recurringRoutes.post("/:id/ajusta", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  const series = await seriesInWorkspace(id, workspace.id);
  if (series.status !== "active") {
    throw new ConflictError("Només es pot editar una sèrie activa");
  }
  const data = settingsSchema.parse(await c.req.parseBody());
  await updateSeriesSettings(id, { cadence: data.cadence, amountMode: data.amount_mode });

  return fragment(
    c,
    await withOob(
      ...(await redraw(c, workspace.id, workspace.code, id)),
      toast("S'ha desat", "success"),
    ),
  );
});

recurringRoutes.post("/:id/segueix", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  const series = await seriesInWorkspace(id, workspace.id);
  if (series.status !== "active" || isContribution(series)) {
    throw new ConflictError("Aquesta sèrie no pot canviar els càrrecs que segueix");
  }
  const { segueix } = followSchema.parse(await c.req.parseBody());
  if (segueix === "tots") await followAll(series);
  else if (!(await followByAmount(series))) {
    throw new ConflictError("No hi ha cap càrrec d'un import semblant al previst");
  }

  return fragment(
    c,
    await withOob(
      ...(await redraw(c, workspace.id, workspace.code, id)),
      toast("S'ha desat", "success"),
    ),
  );
});

recurringRoutes.post("/:id/import", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  const series = await seriesInWorkspace(id, workspace.id);
  if (series.status !== "active") {
    throw new ConflictError("Només es pot editar l'import d'una sèrie activa");
  }

  const body = await c.req.parseBody();
  const parsed = updateAmountSchema.safeParse(body);
  if (!parsed.success) {
    return fragment(
      c,
      await withOob(toast(zodErrors(parsed.error).amount?.[0] ?? "Revisa l'import", "error")),
      422,
    );
  }

  // Keeps the series' direction; the form sends the absolute value.
  const sign = money(series.expectedAmount).isNegative() ? -1 : 1;
  const fresh = money(parsed.data.amount).abs().times(sign);
  await updateSeriesAmount(id, toMoneyString(fresh));

  return fragment(
    c,
    await withOob(
      ...(await redraw(c, workspace.id, workspace.code, id)),
      toast("S'ha actualitzat l'import", "success"),
    ),
  );
});

recurringRoutes.post("/:id/confirma", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  const series = await seriesInWorkspace(id, workspace.id);
  if (series.status !== "suggested") {
    throw new ConflictError("Aquesta sèrie ja no és una proposta");
  }

  await confirmSeries(id, { cadence: series.cadence, amountMode: "exact" });

  return fragment(
    c,
    await withOob(
      ...(await redraw(c, workspace.id, workspace.code, await selectedFrom(c))),
      toast(`«${series.label}» entra a la previsió`, "success"),
    ),
  );
});

recurringRoutes.post("/:id/descarta", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  await seriesInWorkspace(id, workspace.id);
  await dismissSeries(id);

  return fragment(
    c,
    await withOob(...(await redraw(c, workspace.id, workspace.code, await selectedFrom(c)))),
  );
});

recurringRoutes.post("/:id/recupera", requireEditor, async (c) => {
  const workspace = currentWorkspace(c);
  const id = idFromRoute(c.req.param("id"), "Aquesta sèrie no existeix");
  const series = await seriesInWorkspace(id, workspace.id);
  if (series.status !== "dismissed") {
    throw new ConflictError("Aquesta sèrie ja no està descartada");
  }
  await restoreSeries(series);

  return fragment(
    c,
    await withOob(
      ...(await redraw(
        c,
        workspace.id,
        workspace.code,
        await selectedFrom(c),
        ["summary", "confirmed", "detail"],
        true,
      )),
      toast(`«${series.label}» torna a la previsió`, "success"),
    ),
  );
});
