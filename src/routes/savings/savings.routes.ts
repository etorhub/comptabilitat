/**
 * Estalvi routes. Every member reads; "Pot classificar" sets the goal, the
 * challenges and the stamps.
 */

import { Hono, type Context } from "hono";

import { fieldError, zodErrors } from "../../components/form.ts";
import { workspacePage } from "../../components/workspace-page.ts";
import { roleAtLeast } from "../../db/schema/index.ts";
import {
  clearToast,
  fragment,
  idFromRoute,
  page,
  pushUrl,
  redirect,
  withOob,
} from "../../lib/http.ts";
import type { Html } from "../../lib/html.ts";
import { todayLocal } from "../../lib/time.ts";
import { currentRole, currentWorkspace, requireEditor } from "../../middleware/workspace.ts";
import { topCategories } from "../../services/categories.ts";
import {
  challengeBoard,
  goalChoice,
  placeStamp,
  removeChallenge,
  savingsView,
  setChallenge,
  setGoal,
} from "../../services/savings.ts";
import {
  Challenges,
  GoalHistory,
  GoalPicker,
  type ChallengesProps,
  type GoalPickerProps,
} from "./savings.fragment.ts";
import { ClosedMonthPage, GoalPage, NoGoalPage, OpenMonthPage } from "./savings.page.ts";
import {
  challengeSchema,
  goalSchema,
  monthSchema,
  stampSchema,
  suggestionSchema,
} from "./savings.schema.ts";

export const savingsRoutes = new Hono();

const isEditor = (c: Context) => roleAtLeast(currentRole(c), "editor");
const typed = (value: unknown) => (typeof value === "string" ? value : "");

const spendingCategories = (ledgerId: number) => topCategories(ledgerId, "expense");

savingsRoutes.get("/", async (c) => {
  const { id, code } = currentWorkspace(c);
  const canEdit = isEditor(c);
  const { mes } = monthSchema.parse(c.req.query());
  const [view, categories] = await Promise.all([
    savingsView(id, todayLocal(), mes),
    canEdit ? spendingCategories(id) : [],
  ]);

  let content: Html;
  if (view.kind === "open") content = OpenMonthPage({ code, canEdit, view, categories });
  else if (view.kind === "closed") content = ClosedMonthPage({ code, canEdit, view });
  else if (canEdit) content = GoalPage(pickerProps(code, view.choice, c.req.query("import")));
  else content = NoGoalPage();

  return page(c, await workspacePage(c, "Estalvi", content, { legacy: false }));
});

// --- The goal --------------------------------------------------------------

/** With nothing written, the goal in force or the middle starting point. */
function pickerProps(
  code: string,
  choice: GoalPickerProps["choice"],
  written: string | undefined,
): GoalPickerProps {
  if (written === undefined) {
    const middle = choice.points[Math.min(1, choice.points.length - 1)]?.amount ?? null;
    return { code, choice, goal: choice.current ?? middle };
  }
  const parsed = goalSchema.safeParse({ import: written });
  return parsed.success
    ? { code, choice, goal: parsed.data.import }
    : { code, choice, goal: null, typed: written };
}

async function picker(c: Context): Promise<GoalPickerProps> {
  const { id, code } = currentWorkspace(c);
  return pickerProps(code, await goalChoice(id, todayLocal()), c.req.query("import"));
}

savingsRoutes.get("/objectiu", async (c) => {
  if (!isEditor(c)) return redirect(c, `/e/${currentWorkspace(c).code}/estalvi`);
  const content = GoalPage(await picker(c));
  return page(c, await workspacePage(c, "Objectiu d'estalvi", content, { legacy: false }));
});

function pushGoal(c: Context): void {
  const written = c.req.query("import") ?? "";
  pushUrl(
    c,
    `/e/${currentWorkspace(c).code}/estalvi/objectiu?import=${encodeURIComponent(written)}`,
  );
}

savingsRoutes.get("/fragment/objectiu", requireEditor, async (c) => {
  pushGoal(c);
  return fragment(c, GoalPicker(await picker(c)));
});

/** All but the field, which is being written in. */
savingsRoutes.get("/fragment/objectiu/historia", requireEditor, async (c) =>
  fragment(c, GoalHistory(await picker(c))),
);

savingsRoutes.post("/objectiu", requireEditor, async (c) => {
  const { id, code } = currentWorkspace(c);
  const body = await c.req.parseBody();
  const parsed = goalSchema.safeParse(body);
  if (!parsed.success) {
    const props = {
      code,
      choice: await goalChoice(id, todayLocal()),
      goal: null,
      typed: typed(body.import),
      error: fieldError(zodErrors(parsed.error), "import"),
    };
    return fragment(c, await withOob(GoalPicker(props), clearToast()), 422);
  }
  await setGoal(id, parsed.data.import, todayLocal());
  return redirect(c, `/e/${code}/estalvi`);
});

// --- Challenges ------------------------------------------------------------

async function challenges(
  c: Context,
  position = 0,
  failed: Pick<ChallengesProps, "values" | "errors"> = {},
) {
  const { id, code } = currentWorkspace(c);
  const [board, categories] = await Promise.all([
    challengeBoard(id, todayLocal(), position),
    spendingCategories(id),
  ]);
  return withOob(
    Challenges({ code, board, canEdit: isEditor(c), categories, ...failed }),
    clearToast(),
  );
}

savingsRoutes.get("/fragment/reptes", requireEditor, async (c) => {
  const { proposta } = suggestionSchema.parse(c.req.query());
  return fragment(c, await challenges(c, proposta));
});

savingsRoutes.post("/reptes", requireEditor, async (c) => {
  const body = await c.req.parseBody();
  const parsed = challengeSchema.safeParse(body);
  if (!parsed.success) {
    const values = { categoria: typed(body.categoria), limit: typed(body.limit) };
    return fragment(
      c,
      await challenges(c, 0, { values, errors: zodErrors(parsed.error) }),
      422,
    );
  }
  const { categoria, limit } = parsed.data;
  await setChallenge(currentWorkspace(c).id, categoria, limit, todayLocal());
  return fragment(c, await challenges(c));
});

savingsRoutes.post("/reptes/:id/treu", requireEditor, async (c) => {
  const category = idFromRoute(c.req.param("id"), "Aquest repte no existeix");
  await removeChallenge(currentWorkspace(c).id, category, todayLocal());
  return fragment(c, await challenges(c));
});

// --- Stamps ----------------------------------------------------------------

savingsRoutes.post("/segell", requireEditor, async (c) => {
  const { id, code } = currentWorkspace(c);
  const { mes } = stampSchema.parse(await c.req.parseBody());
  const today = todayLocal();
  await placeStamp(id, mes, today);

  const view = await savingsView(id, today, mes);
  if (view.kind !== "closed") return redirect(c, `/e/${code}/estalvi`);
  return fragment(
    c,
    await withOob(ClosedMonthPage({ code, canEdit: true, view, pressed: true }), clearToast()),
  );
});
