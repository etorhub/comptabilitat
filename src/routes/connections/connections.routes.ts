/**
 * Bank connections. Installation administrators only.
 *
 * DECISION ABOUT SYNCHRONIZATION. In the Python application, pressing
 * «Sincronitza» ran the whole import **inside the HTTP request**, with no
 * time limit at all (`routes/connections.py:127`). With the
 * `proxy_read_timeout 300s` of the nginx sitting in front, a first import of
 * 24 months of history is a 502 waiting to happen.
 *
 * Here the job starts in the background and the route answers straight away
 * with the `sync_runs` row in the «running» state. The fragment it returns
 * polls a status route and, when the job finishes, the new fragment no longer
 * carries a trigger: the poll stops by itself. If the job never finishes, the
 * attempt counter stops it. **It is one of the application's two polls** (the
 * other being the one for jobs in progress at `/feines`).
 *
 * There is no queue and no broker because neither is needed: this is a
 * single-machine installation and the bank only allows a few calls a day.
 */

import { desc, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";

import { Layout } from "../../components/layout.ts";
import { sidebarEspais } from "../../components/workspace-page.ts";
import { db } from "../../db/client.ts";
import {
  accounts,
  bankConnections,
  ledgers,
  syncRuns,
  type SyncRun,
} from "../../db/schema/index.ts";
import { config } from "../../lib/config.ts";
import {
  AppError,
  NotFoundError,
  fragment,
  idFromRoute,
  moved,
  page,
  redirect,
  toast,
  toastOnly,
  withOob,
} from "../../lib/http.ts";
import { maskIban } from "../../lib/format.ts";
import { daysBetween, todayLocal } from "../../lib/time.ts";
import { currentUser } from "../../middleware/session.ts";
import { moveAccountToWorkspace, type TransactionSummary } from "../../services/accounts.ts";
import { lastBalance } from "../../services/balances.ts";
import {
  connectionsToDelete,
  deleteConnections,
  openConnections,
} from "../../services/connections.ts";
import { finishAuthorization, beginAuthorization } from "../../services/consent.ts";
import { startJob } from "../../services/job-runs.ts";
import { alreadySyncing, openImport, runTheImport } from "../../services/sync.ts";
import {
  SyncState,
  AccountRow,
  DeleteConfirm,
  DeleteSlot,
  List,
  type ConnectionView,
} from "./connections.fragment.ts";
import { ConnectionsPage } from "./connections.page.ts";
import { attemptFromQuery, ATTEMPT_PARAM } from "../../lib/polling.ts";
import {
  assignSchema,
  authorizeSchema,
  callbackSchema,
  deleteSchema,
  syncSchema,
} from "./connections.schema.ts";

export const connectionsRoutes = new Hono();

async function listConnections(): Promise<ConnectionView[]> {
  const connections = await openConnections();

  const today = todayLocal();
  const result: ConnectionView[] = [];

  for (const connection of connections) {
    const accountList = await db
      .select()
      .from(accounts)
      .where(eq(accounts.connectionId, connection.id))
      .orderBy(accounts.name);

    result.push({
      id: connection.id,
      name: connection.name,
      aspspName: connection.aspspName,
      status: connection.status,
      validUntil: connection.validUntil,
      lastSyncAt: connection.lastSyncAt,
      lastError: connection.lastError,
      daysToExpiry:
        connection.validUntil === null
          ? null
          : daysBetween(today, connection.validUntil.toISOString().slice(0, 10)),
      accountList: await Promise.all(
        accountList.map(async (account) => ({
          id: account.id,
          name: account.name || account.product || maskIban(account.iban),
          ibanMasked: maskIban(account.iban),
          currency: account.currency,
          ledgerId: account.ledgerId,
          balance: (await lastBalance(account.id))?.amount ?? null,
          isActive: account.isActive,
        })),
      ),
    });
  }

  return result;
}

const activeWorkspaces = () =>
  db.select().from(ledgers).where(eq(ledgers.isActive, true)).orderBy(ledgers.position);

// --- Page ------------------------------------------------------------------

connectionsRoutes.get("/", async (c) => {
  if (!c.req.path.startsWith("/administracio/bancs")) {
    return moved(c, "/administracio/bancs");
  }
  const user = currentUser(c);
  const [connections, workspaces, mine] = await Promise.all([
    listConnections(),
    activeWorkspaces(),
    sidebarEspais(user.id),
  ]);

  const state = c.req.query("estat");
  const callbackResult =
    state === undefined
      ? undefined
      : { ok: state === "ok", reason: c.req.query("motiu") ?? "" };

  return page(
    c,
    Layout({
      title: "Bancs",
      user,
      csrfToken: c.get("csrfToken") ?? "",
      path: c.req.path,
      workspaces: mine,
      admin: true,
      legacy: false,
      children: ConnectionsPage({ connections, workspaces, callbackResult }),
    }),
  );
});

// --- Authorization ---------------------------------------------------------

/**
 * Starts the authorization.
 *
 * The forms are `hx-post`. The CSRF token is published once, on the
 * `<body>`'s `hx-headers`, and a plain submit never sends it — the middleware
 * then answers «El formulari ha caducat». `redirect()` replies with
 * `HX-Redirect`, so the bank's page is a full navigation.
 */
connectionsRoutes.post("/autoritza", async (c) => {
  const user = currentUser(c);
  const parsed = authorizeSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) throw new AppError("Petició no vàlida", 422);

  const { authorizationUrl } = await beginAuthorization({
    aspspName: parsed.data.aspsp_name,
    aspspCountry: parsed.data.aspsp_country,
    psuType: parsed.data.psu_type,
    connectionId: parsed.data.connection_id,
    userId: user.id,
  });

  return redirect(c, authorizationUrl);
});

/**
 * The return from the bank.
 *
 * **This route is unauthenticated and exempt from CSRF**, because whoever
 * arrives here comes from the bank and carries no token of ours. What
 * protects it is the single-use `eb_auth_state` that created the connection.
 * See `middleware/csrf.ts`.
 */
export const callbackRoute = new Hono();

callbackRoute.get("/api/auth/callback", async (c) => {
  const parsed = callbackSchema.safeParse(c.req.query());
  const base = `${config.publicBaseUrl}/administracio/bancs`;

  if (!parsed.success || parsed.data.error || !parsed.data.code || !parsed.data.state) {
    const reason = encodeURIComponent(parsed.success ? (parsed.data.error ?? "") : "");
    return c.redirect(`${base}?estat=error&motiu=${reason}`, 303);
  }

  try {
    await finishAuthorization(parsed.data.code, parsed.data.state);
    return c.redirect(`${base}?estat=ok`, 303);
  } catch (error) {
    const reason = encodeURIComponent(error instanceof Error ? error.message : "desconegut");
    return c.redirect(`${base}?estat=error&motiu=${reason}`, 303);
  }
});

// --- Synchronization -------------------------------------------------------

async function lastRun(connectionId: number): Promise<SyncRun | null> {
  const [run] = await db
    .select()
    .from(syncRuns)
    .where(eq(syncRuns.connectionId, connectionId))
    .orderBy(desc(syncRuns.startedAt))
    .limit(1);
  return run ?? null;
}

connectionsRoutes.post("/:id/sincronitza", async (c) => {
  const id = idFromRoute(c.req.param("id"), "Aquesta connexió no existeix");
  const parsed = syncSchema.safeParse(await c.req.parseBody());

  const [connection] = await db
    .select()
    .from(bankConnections)
    .where(eq(bankConnections.id, id))
    .limit(1);
  if (!connection) throw new NotFoundError("Aquesta connexió no existeix");

  if (connection.status !== "active") {
    return toastOnly(c, "Aquesta connexió no està activa", 422);
  }

  // Under PSD2 the bank limits queries made without the user present, and two
  // imports of the same connection at once spend them twice over. If one is
  // already alive, that is the one shown.
  if (await alreadySyncing(id)) {
    return fragment(c, SyncState({ connectionId: id, run: await lastRun(id) }));
  }

  // The sync_runs row is created **before** answering, so the fragment can
  // already carry the poll. The same import is also a `sync` row in
  // job_runs: otherwise Tasques keeps saying it never ran. startJob returns
  // as soon as that row exists and does the import in the background.
  const run = await openImport(connection, "manual");
  const daysBack = parsed.success ? parsed.data.days_back : null;

  await startJob("sync", "manual", async () => {
    const result = await runTheImport(connection, run, { daysBack });
    const line = `${connection.aspspName}: ${result.inserted} nous, ${result.updatedCount} actualitzats`;
    return result.errors.length > 0 ? `${line} (${result.errors.length} errors)` : line;
  });

  return fragment(c, SyncState({ connectionId: id, run: run ?? null }));
});

/** The state of an import. The fragment stops by itself when the job ends. */
connectionsRoutes.get("/:id/fragment/sync", async (c) => {
  const id = idFromRoute(c.req.param("id"), "Aquesta connexió no existeix");
  // The attempt counter comes in the URL: the poll has a limit and the server
  // holds it, not the client. See `lib/polling.ts`.
  const attempt = attemptFromQuery(c.req.query(ATTEMPT_PARAM));
  return fragment(c, SyncState({ connectionId: id, run: await lastRun(id), attempt }));
});

// --- Deleting ---------------------------------------------------------------

function idsToDelete(values: unknown): number[] {
  const parsed = deleteSchema.safeParse(values);
  if (!parsed.success) throw new NotFoundError("Aquesta connexió no existeix");
  return parsed.data.id;
}

/** `targeta` names the card the question opens in; without it, above the list. */
const cardFromQuery = (c: Context): number | null =>
  c.req.query("targeta") === undefined
    ? null
    : idFromRoute(c.req.query("targeta"), "Aquesta connexió no existeix");

/** The question before deleting. With nothing chosen, the empty slot back. */
connectionsRoutes.get("/fragment/esborra", async (c) => {
  const card = cardFromQuery(c);
  const ids = idsToDelete({ id: c.req.queries("id") });
  if (ids.length === 0) return fragment(c, DeleteSlot({ card }));
  return fragment(c, DeleteConfirm({ card, targets: await connectionsToDelete(ids) }));
});

connectionsRoutes.post("/esborra", async (c) => {
  const ids = idsToDelete(await c.req.parseBody({ all: true }));
  if (ids.length === 0) return toastOnly(c, "Tria quina connexió vols esborrar", 422);

  const deleted = await deleteConnections(ids);
  const [connections, workspaces] = await Promise.all([listConnections(), activeWorkspaces()]);
  const what =
    deleted.length === 1
      ? `Connexió amb ${deleted[0]?.aspspName} esborrada`
      : `${deleted.length} connexions esborrades`;
  const kept = deleted.some((connection) => connection.movements > 0)
    ? ". Els moviments es conserven"
    : "";
  return fragment(
    c,
    await withOob(List({ connections, workspaces }), toast(`${what}${kept}`, "success")),
  );
});

// --- Accounts --------------------------------------------------------------

/**
 * Assigns an account to a workspace.
 *
 * The work is done by `moveAccountToWorkspace()`: it is delicate enough —it
 * touches the account's whole history— not to live inside a route handler.
 */
connectionsRoutes.post("/comptes/:id/espai", async (c) => {
  const id = idFromRoute(c.req.param("id"), "Aquesta connexió no existeix");
  const parsed = assignSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) throw new AppError("Petició no vàlida", 422);

  const summary = await moveAccountToWorkspace(id, parsed.data.ledger_id);

  const [workspaces, connections] = await Promise.all([activeWorkspaces(), listConnections()]);
  const view = connections
    .flatMap((con) => con.accountList)
    .find((accountView) => accountView.id === id);

  if (!view) throw new NotFoundError("Aquest compte no existeix");

  return fragment(
    c,
    await withOob(
      AccountRow({ account: view, workspaces }),
      toast(moveMessage(parsed.data.ledger_id, summary), "success"),
    ),
  );
});

/** What happened, said in one line. */
function moveMessage(newWorkspace: number | null, summary: TransactionSummary): string {
  if (newWorkspace === null) return "El compte ja no pertany a cap espai";

  const parts = [`${summary.moved} moviments moguts`];
  if (summary.kept > 0) {
    parts.push(`${summary.kept} amb la categoria que hi havies posat`);
  }
  if (summary.undoneTransfers > 0) {
    parts.push(`${summary.undoneTransfers} traspassos desfets a l'espai anterior`);
  }
  return parts.join(", ");
}

export { List };
