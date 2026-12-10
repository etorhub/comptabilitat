/**
 * Email alerts.
 *
 * A port of `backend/tests/test_notifications.py`. The mail server is
 * simulated: no test touches anything outside.
 */

import { beforeEach, describe, expect, mock, test } from "bun:test";
import { eq, isNull } from "drizzle-orm";

interface SentMail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

const sent: SentMail[] = [];
let serverCrashes = false;

mock.module("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: (options: SentMail) => {
        if (serverCrashes) throw new Error("servidor caigut");
        sent.push(options);
        return Promise.resolve({ messageId: "1" });
      },
      close: () => undefined,
    }),
  },
}));

const { db } = await import("../src/db/client.ts");
const { accounts, alerts, balances, bankConnections, categories, ledgers, recurringSeries } =
  await import("../src/db/schema/index.ts");
const { config } = await import("../src/lib/config.ts");
const { addDays, todayLocal } = await import("../src/lib/time.ts");
const { sendMail, renderSummary } = await import("../src/lib/email.ts");
const { checkOverdrafts } = await import("../src/services/forecast.ts");
const { checkMissingBills } = await import("../src/services/recurring.ts");
const { notifyPending } = await import("../src/services/notify.ts");

import type { AlertSeverity, Ledger } from "../src/db/schema/index.ts";
import { espaiUi } from "../src/lib/espai-color.ts";

/** The `config` is `as const` for the type, but the fields can be touched. */
const settings = config as {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPassword: string;
  smtpFrom: string;
  alertRecipients: string[];
};

function configureMail(): void {
  settings.smtpHost = "smtp.example.com";
  settings.smtpPort = 587;
  settings.smtpUser = "usuari";
  settings.smtpPassword = "secret";
  settings.smtpFrom = "comptes@example.com";
  settings.alertRecipients = ["etor@example.com"];
}

async function createAlert(
  title = "Possible descobert",
  severity: AlertSeverity = "warning",
  key = "a",
  ledgerId: number | null = null,
): Promise<void> {
  await db.insert(alerts).values({
    ledgerId,
    type: "projected_overdraft",
    severity,
    status: "new",
    dedupKey: key,
    title,
    body: "El saldo baixaria de zero el 12/09/2026.",
    payload: {},
  });
}

beforeEach(async () => {
  sent.length = 0;
  serverCrashes = false;
  configureMail();
  await db.delete(recurringSeries);
  await db.delete(alerts);
  await db.delete(balances);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(ledgers);
});

describe("the digest", () => {
  test("includes every alert and the application's URL", async () => {
    const { html, text } = await renderSummary(
      [
        {
          severity: "warning",
          title: "Primer",
          body: "b",
          ledgerName: "",
          created: "01/01/2026",
        },
        { severity: "info", title: "Segon", body: "b", ledgerName: "", created: "01/01/2026" },
      ],
      "Resum",
      "Avisos nous",
    );

    expect(html).toContain("Primer");
    expect(html).toContain("Segon");
    expect(text).toContain("Primer");
    expect(text).toContain("Segon");
    expect(html).toContain(config.publicBaseUrl);
  });

  test("escapes what comes from the bank", async () => {
    const { html } = await renderSummary(
      [
        {
          severity: "info",
          title: "<script>alert(1)</script>",
          body: "",
          ledgerName: "",
          created: "",
        },
      ],
      "Resum",
      "",
    );

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("the sending", () => {
  test("with no configuration nothing is sent", async () => {
    settings.smtpHost = "";
    await createAlert();

    const result = await notifyPending();

    expect(result).toContain("no hi ha destinataris");
    const [alert] = await db.select().from(alerts);
    expect(alert?.notifiedAt).toBeNull();
  });

  test("the alerts are sent and marked", async () => {
    await createAlert("Primer", "warning", "1");
    await createAlert("Segon", "warning", "2");

    const result = await notifyPending();

    expect(result).toContain("2 avisos enviats");
    expect(sent.length).toBe(1);
    expect(sent[0]?.to).toEqual(["etor@example.com"]);
    expect(sent[0]?.subject).toContain("Resum d'avisos (2)");

    const withoutNotifying = await db.select().from(alerts).where(isNull(alerts.notifiedAt));
    expect(withoutNotifying.length).toBe(0);
  });

  test("the sending is not repeated", async () => {
    await createAlert();
    await notifyPending();

    expect(await notifyPending()).toBe("Cap avis pendent d'enviar");
    expect(sent.length).toBe(1);
  });

  test("urgent mode only sends the critical ones", async () => {
    await createAlert("Normal", "warning", "1");
    await createAlert("Urgent", "critical", "2");

    const result = await notifyPending(true);

    expect(result).toContain("1 avisos enviats");
    expect(sent[0]?.subject).toContain("Urgent");

    const pending = await db.select().from(alerts).where(isNull(alerts.notifiedAt));
    expect(pending.map((a) => a.title)).toEqual(["Normal"]);
  });

  test("dismissed alerts are not sent", async () => {
    await createAlert();
    await db.update(alerts).set({ status: "dismissed" });

    expect(await notifyPending()).toBe("Cap avis pendent d'enviar");
  });

  test("a server error breaks nothing", async () => {
    serverCrashes = true;
    await createAlert();

    expect(await sendMail("Prova", "<p>hola</p>", "hola")).toBe(false);
    expect(await notifyPending()).toContain("ha fallat");
  });
});

describe("each workspace has its own recipients", () => {
  test("a workspace's alert only goes to whoever it concerns", async () => {
    const [workspace] = await db
      .insert(ledgers)
      .values({
        code: "calella",
        name: "Calella",
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position: 0,
        isActive: true,
        alertRecipients: ["sogra@example.com"],
      })
      .returning();

    await createAlert("Descobert a Calella", "warning", "c1", workspace?.id ?? 0);
    await createAlert("Sincronitzacio fallida", "warning", "g1", null);

    await notifyPending();

    expect(sent.length).toBe(2);
    const byWorkspace = sent.find((c) => c.subject.includes("Calella"));
    const general = sent.find((c) => !c.subject.includes("Calella"));

    expect(byWorkspace?.to).toEqual(["sogra@example.com"]);
    expect(general?.to).toEqual(["etor@example.com"]);
    expect(byWorkspace?.html).not.toContain("Sincronitzacio fallida");
  });

  test("the workspace appears in the digest's subtitle", async () => {
    const [workspace] = await db
      .insert(ledgers)
      .values({
        code: "pardals",
        name: "Pardals",
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position: 0,
        isActive: true,
        alertRecipients: [],
      })
      .returning();

    await createAlert("Un avis", "warning", "p1", workspace?.id ?? 0);
    await notifyPending();

    expect(sent[0]?.html).toContain("Pardals");
    // With no recipients of its own, it falls back to the general ones.
    expect(sent[0]?.to).toEqual(["etor@example.com"]);
  });
});

/**
 * 1000 EUR and a bill of 200 every five days. The balance crosses zero after
 * 14 days, so the avís is a warning and would otherwise wait for the digest.
 */
async function workspaceNearingOverdraft(): Promise<Ledger> {
  const [createdOne] = await db
    .insert(ledgers)
    .values({
      code: "personal",
      name: "Personal",
      description: "",
      currency: "EUR",
      color: "#2563eb",
      colorUi: espaiUi("#2563eb"),
      overdraftThreshold: "0.00",
      position: 0,
      isActive: true,
      alertRecipients: [],
    })
    .returning();
  const workspace = createdOne as Ledger;

  const [category] = await db
    .insert(categories)
    .values({
      ledgerId: workspace.id,
      parentId: null,
      slug: "lloguer-mail",
      name: "Lloguer",
      kind: "expense",
      color: "#000000",
      icon: "",
      isSystem: false,
      position: 0,
    })
    .returning();

  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "P",
      aspspName: "S",
      aspspCountry: "ES",
      psuType: "personal",
      status: "active",
      lastError: "",
    })
    .returning();

  const [account] = await db
    .insert(accounts)
    .values({
      connectionId: connection?.id ?? 0,
      ledgerId: workspace.id,
      ebAccountUid: "uid-mail",
      name: "C",
      product: "",
      iban: "ES00",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();

  await db.insert(balances).values({
    accountId: account?.id ?? 0,
    balanceType: "CLBD",
    amount: "1000.00",
    currency: "EUR",
    referenceDate: todayLocal(),
    fetchedAt: new Date(),
  });

  await db.insert(recurringSeries).values({
    ledgerId: workspace.id,
    signature: "c-mail|m-|out-test",
    label: "Lloguer",
    merchantId: null,
    categoryId: category?.id ?? 0,
    cadence: "monthly",
    expectedAmount: "-200.00",
    amountTolerance: "5.00",
    amountMode: "exact",
    intervalDays: 5,
    confidence: 1,
    occurrencesCount: 3,
    firstSeenDate: addDays(todayLocal(), -90),
    lastSeenDate: addDays(todayLocal(), -30),
    nextExpectedDate: addDays(todayLocal(), 1),
    status: "active",
    includeInForecast: true,
  });

  return workspace;
}

describe("a projected overdraft is mailed when it is created", () => {
  test("a warning beyond 14 days goes out at once, and not again", async () => {
    const workspace = await workspaceNearingOverdraft();

    expect(await checkOverdrafts(workspace, 60)).toBe(1);

    const [alert] = await db
      .select()
      .from(alerts)
      .where(eq(alerts.type, "projected_overdraft"));
    expect(alert?.severity).toBe("warning");
    expect(alert?.notifiedAt).not.toBeNull();
    expect(sent.length).toBe(1);
    expect(sent[0]?.to).toEqual(["etor@example.com"]);
    expect(sent[0]?.subject).toBe(alert?.title);
    expect(sent[0]?.html).toContain("Possible descobert");
    expect(sent[0]?.html).not.toContain("Resum d'avisos");

    expect(await checkOverdrafts(workspace, 60)).toBe(0);
    expect(sent.length).toBe(1);
  });

  test("other pending alerts stay for the digest", async () => {
    const workspace = await workspaceNearingOverdraft();
    await db.insert(alerts).values({
      ledgerId: null,
      type: "sync_failed",
      severity: "warning",
      status: "new",
      dedupKey: "sync-apart",
      title: "Sincronitzacio fallida",
      body: "L'intent del dia ha fallat.",
      payload: {},
    });

    await checkOverdrafts(workspace, 60);

    expect(sent.length).toBe(1);
    expect(sent[0]?.html).not.toContain("Sincronitzacio fallida");
    expect(sent[0]?.subject).toContain("possible descobert");

    const pending = await db.select().from(alerts).where(isNull(alerts.notifiedAt));
    expect(pending.map((a) => a.type)).toEqual(["sync_failed"]);
  });

  test("a failed send is retried by the digest", async () => {
    const workspace = await workspaceNearingOverdraft();
    serverCrashes = true;

    expect(await checkOverdrafts(workspace, 60)).toBe(1);

    const [alert] = await db.select().from(alerts);
    expect(alert?.notifiedAt).toBeNull();
    expect(sent.length).toBe(0);

    serverCrashes = false;
    expect(await notifyPending()).toContain("1 avisos enviats");
    expect(sent.length).toBe(1);
    expect(sent[0]?.subject).toContain("Resum d'avisos");

    const [retried] = await db.select().from(alerts);
    expect(retried?.notifiedAt).not.toBeNull();
  });
});

/**
 * One row per subject. A new day updates it; mail goes out only when the
 * row is new or the situation gets worse.
 */
describe("an alert updates in place", () => {
  const today = "2026-06-15";

  async function overdraftWorkspace(): Promise<{ workspace: Ledger; seriesId: number }> {
    const [createdOne] = await db
      .insert(ledgers)
      .values({
        code: "personal",
        name: "Personal",
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position: 0,
        isActive: true,
        alertRecipients: [],
      })
      .returning();
    const workspace = createdOne as Ledger;

    const [category] = await db
      .insert(categories)
      .values({
        ledgerId: workspace.id,
        parentId: null,
        slug: "lloguer-vida",
        name: "Lloguer",
        kind: "expense",
        color: "#000000",
        icon: "",
        isSystem: false,
        position: 0,
      })
      .returning();

    const [connection] = await db
      .insert(bankConnections)
      .values({
        name: "P",
        aspspName: "S",
        aspspCountry: "ES",
        psuType: "personal",
        status: "active",
        lastError: "",
      })
      .returning();

    const [account] = await db
      .insert(accounts)
      .values({
        connectionId: connection?.id ?? 0,
        ledgerId: workspace.id,
        ebAccountUid: "uid-vida",
        name: "C",
        product: "",
        iban: "ES00",
        currency: "EUR",
        cashAccountType: "CACC",
        usage: "PRIV",
        isActive: true,
        raw: {},
      })
      .returning();

    await db.insert(balances).values({
      accountId: account?.id ?? 0,
      balanceType: "CLBD",
      amount: "1000.00",
      currency: "EUR",
      referenceDate: today,
      fetchedAt: new Date(),
    });

    const [series] = await db
      .insert(recurringSeries)
      .values({
        ledgerId: workspace.id,
        signature: "vida|lloguer",
        label: "Lloguer",
        merchantId: null,
        categoryId: category?.id ?? 0,
        cadence: "monthly",
        expectedAmount: "-1500.00",
        amountTolerance: "5.00",
        amountMode: "exact",
        intervalDays: 60,
        confidence: 1,
        occurrencesCount: 3,
        firstSeenDate: "2026-03-15",
        lastSeenDate: "2026-05-15",
        nextExpectedDate: "2026-07-05",
        status: "active",
        includeInForecast: true,
      })
      .returning();

    return { workspace, seriesId: series?.id ?? 0 };
  }

  async function setBill(seriesId: number, day: string, amount: string): Promise<void> {
    await db
      .update(recurringSeries)
      .set({ nextExpectedDate: day, expectedAmount: amount })
      .where(eq(recurringSeries.id, seriesId));
  }

  test("one overdraft row, mailed again only when the breach gets worse", async () => {
    const { workspace, seriesId } = await overdraftWorkspace();

    expect(await checkOverdrafts(workspace, 60, today)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toContain("d'aquí");
    expect(sent[0]?.html).toContain("previsió");

    let rows = await db.select().from(alerts).where(eq(alerts.type, "projected_overdraft"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dedupKey).toBe(`overdraft:${workspace.id}`);
    const id = rows[0]?.id;

    await setBill(seriesId, "2026-06-20", "-1500.00");
    expect(await checkOverdrafts(workspace, 60, today)).toBe(0);
    expect(sent).toHaveLength(2);

    rows = await db.select().from(alerts).where(eq(alerts.type, "projected_overdraft"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(id);
    expect(rows[0]?.severity).toBe("critical");
    const history = rows[0]?.payload.history;
    expect(Array.isArray(history)).toBe(true);
    expect(history).toHaveLength(1);

    await setBill(seriesId, "2026-08-01", "-1100.00");
    await checkOverdrafts(workspace, 60, today);
    expect(sent).toHaveLength(2);

    await db
      .update(alerts)
      .set({ status: "dismissed" })
      .where(eq(alerts.id, id ?? 0));
    await checkOverdrafts(workspace, 60, today);
    expect(sent).toHaveLength(2);
    expect((await db.select().from(alerts))[0]?.status).toBe("dismissed");

    await setBill(seriesId, "2026-06-18", "-2000.00");
    await checkOverdrafts(workspace, 60, today);
    expect(sent).toHaveLength(3);
    expect((await db.select().from(alerts))[0]?.status).toBe("new");
    expect((await db.select().from(alerts))[0]?.payload.reopenedOnce).toBe(true);

    await db
      .update(alerts)
      .set({ status: "dismissed" })
      .where(eq(alerts.id, id ?? 0));
    await setBill(seriesId, "2026-06-16", "-3000.00");
    await checkOverdrafts(workspace, 60, today);
    expect(sent).toHaveLength(3);
    expect((await db.select().from(alerts))[0]?.status).toBe("dismissed");

    await db
      .update(recurringSeries)
      .set({ status: "ended", includeInForecast: false })
      .where(eq(recurringSeries.id, seriesId));
    await checkOverdrafts(workspace, 60, today);
    expect(sent).toHaveLength(3);
    expect((await db.select().from(alerts))[0]?.status).toBe("resolved");
  });

  test("a missing bill stays one row, and income is not called a bill", async () => {
    const [createdOne] = await db
      .insert(ledgers)
      .values({
        code: "personal",
        name: "Personal",
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "0.00",
        position: 0,
        isActive: true,
        alertRecipients: [],
      })
      .returning();
    const ledgerId = createdOne?.id ?? 0;

    const [category] = await db
      .insert(categories)
      .values({
        ledgerId,
        parentId: null,
        slug: "llum-vida",
        name: "Llum",
        kind: "expense",
        color: "#000000",
        icon: "",
        isSystem: false,
        position: 0,
      })
      .returning();

    const [expense] = await db
      .insert(recurringSeries)
      .values({
        ledgerId,
        signature: "vida|llum",
        label: "Llum",
        merchantId: null,
        categoryId: category?.id ?? 0,
        cadence: "monthly",
        expectedAmount: "-40.00",
        amountTolerance: "5.00",
        amountMode: "exact",
        intervalDays: 30,
        confidence: 1,
        occurrencesCount: 3,
        firstSeenDate: "2026-03-01",
        lastSeenDate: "2026-05-01",
        nextExpectedDate: "2026-06-01",
        status: "active",
        includeInForecast: true,
      })
      .returning();

    expect(await checkMissingBills(ledgerId, today)).toBe(1);
    expect(await notifyPending()).toContain("1 avisos enviats");
    expect(sent).toHaveLength(1);

    let rows = await db.select().from(alerts).where(eq(alerts.type, "recurring_missing"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dedupKey).toBe(`missing:${expense?.id}`);
    expect(rows[0]?.title).toContain("el rebut previst");
    expect(rows[0]?.title).not.toContain("ingrés");

    expect(await checkMissingBills(ledgerId, "2026-06-16")).toBe(0);
    expect(await notifyPending()).not.toContain("enviats");
    expect(sent).toHaveLength(1);
    rows = await db.select().from(alerts).where(eq(alerts.type, "recurring_missing"));
    expect(rows).toHaveLength(1);

    await db
      .update(recurringSeries)
      .set({ nextExpectedDate: "2026-05-20" })
      .where(eq(recurringSeries.id, expense?.id ?? 0));
    await checkMissingBills(ledgerId, "2026-06-16");
    expect(await notifyPending()).toContain("1 avisos enviats");
    expect(sent).toHaveLength(2);
    rows = await db.select().from(alerts).where(eq(alerts.type, "recurring_missing"));
    expect(rows).toHaveLength(1);

    await db
      .update(recurringSeries)
      .set({ nextExpectedDate: "2026-06-20" })
      .where(eq(recurringSeries.id, expense?.id ?? 0));
    await checkMissingBills(ledgerId, "2026-06-16");
    expect(sent).toHaveLength(2);
    expect(
      (await db.select().from(alerts).where(eq(alerts.type, "recurring_missing")))[0]?.status,
    ).toBe("resolved");

    await db.insert(recurringSeries).values({
      ledgerId,
      signature: "vida|nomina",
      label: "Nòmina",
      merchantId: null,
      categoryId: category?.id ?? 0,
      cadence: "monthly",
      expectedAmount: "2150.00",
      amountTolerance: "5.00",
      amountMode: "exact",
      intervalDays: 30,
      confidence: 1,
      occurrencesCount: 3,
      firstSeenDate: "2026-03-01",
      lastSeenDate: "2026-05-01",
      nextExpectedDate: "2026-06-01",
      status: "active",
      includeInForecast: true,
    });

    await checkMissingBills(ledgerId, today);
    const [income] = await db
      .select()
      .from(alerts)
      .where(eq(alerts.title, "Nòmina: no ha arribat l'ingrés previst"));
    expect(income).toBeDefined();
  });
});
