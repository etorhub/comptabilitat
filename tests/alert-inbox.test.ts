/**
 * Avisos as an inbox: what each list shows, and what each answer changes.
 *
 * An answer closes the alert and, when it is about a recurrent, moves the
 * recurrent too. None of them sends mail or allows a second one.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import { db } from "../src/db/client.ts";
import {
  accounts,
  alerts,
  bankConnections,
  categories,
  ledgers,
  recurringOccurrences,
  recurringSeries,
  transactions,
  userLedgerPermissions,
  users,
  type AlertSeverity,
  type AlertType,
} from "../src/db/schema/index.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { espaiUi } from "../src/lib/espai-color.ts";
import { addDays, todayLocal } from "../src/lib/time.ts";
import { createAlert } from "../src/services/alerts.ts";
import { episodeOf } from "../src/services/alert-inbox.ts";
import { expectedFlow } from "../src/services/forecast.ts";
import { checkMissingBills } from "../src/services/recurring.ts";
import { PASSWORD, requestAs, signIn, type Session } from "./helpers.ts";

const today = todayLocal();
let ledgerId = 0;
let otherId = 0;
let accountId = 0;
let categoryId = 0;
let editor: Session = { cookie: "", csrf: "" };
let viewer: Session = { cookie: "", csrf: "" };

beforeEach(async () => {
  await db.delete(alerts);
  await db.delete(recurringSeries);
  await db.delete(transactions);
  await db.delete(accounts);
  await db.delete(bankConnections);
  await db.delete(categories);
  await db.delete(userLedgerPermissions);
  await db.delete(users);
  await db.delete(ledgers);

  const [home, other] = await db
    .insert(ledgers)
    .values(
      ["casa", "altre"].map((code, position) => ({
        code,
        name: code,
        description: "",
        currency: "EUR",
        color: "#2563eb",
        colorUi: espaiUi("#2563eb"),
        overdraftThreshold: "100.00",
        position,
        isActive: true,
        alertRecipients: [],
      })),
    )
    .returning();
  ledgerId = home?.id ?? 0;
  otherId = other?.id ?? 0;

  const [connection] = await db
    .insert(bankConnections)
    .values({
      name: "Banc",
      aspspName: "Banc",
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
      ledgerId,
      ebAccountUid: "uid-avisos",
      name: "Compte",
      product: "",
      iban: "ES00",
      currency: "EUR",
      cashAccountType: "CACC",
      usage: "PRIV",
      isActive: true,
      raw: {},
    })
    .returning();
  accountId = account?.id ?? 0;

  const [category] = await db
    .insert(categories)
    .values({
      ledgerId,
      parentId: null,
      slug: "casa",
      name: "Casa",
      kind: "expense",
      color: "#000000",
      icon: "",
      position: 0,
      isSystem: false,
    })
    .returning();
  categoryId = category?.id ?? 0;

  // Both are administrators, who are the ones that see Avisos.
  const passwordHash = await hashPassword(PASSWORD);
  const people = await db
    .insert(users)
    .values(
      ["edita", "mira"].map((name) => ({
        email: `${name}@exemple.cat`,
        fullName: name,
        passwordHash,
        isAdmin: true,
        isActive: true,
      })),
    )
    .returning();
  await db.insert(userLedgerPermissions).values(
    people.map((person, i) => ({
      userId: person.id,
      ledgerId,
      role: i === 0 ? ("editor" as const) : ("viewer" as const),
    })),
  );
  editor = await signIn("edita@exemple.cat");
  viewer = await signIn("mira@exemple.cat");
});

async function movement(key: string, date: string, amount: string, description = key) {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      ledgerId,
      dedupKey: key,
      source: "manual",
      bookingDate: date,
      amount,
      currency: "EUR",
      status: "booked",
      description,
      normalizedDescription: description,
      counterparty: "",
      bankTransactionCode: "",
      categorySource: "none",
      needsReview: false,
      notes: "",
      tags: [],
      isExcluded: false,
      raw: {},
    })
    .returning();
  return row?.id ?? 0;
}

async function series(label: string, amount: string, next: string): Promise<number> {
  const [row] = await db
    .insert(recurringSeries)
    .values({
      ledgerId,
      label,
      signature: label,
      categoryId,
      firstSeenDate: addDays(next, -90),
      lastSeenDate: addDays(next, -30),
      cadence: "monthly",
      intervalDays: 30,
      expectedAmount: amount,
      amountTolerance: "1.00",
      amountMode: "exact",
      nextExpectedDate: next,
      occurrencesCount: 3,
      confidence: 1,
      status: "active",
      includeInForecast: true,
    })
    .returning();
  return row?.id ?? 0;
}

async function alert(
  type: AlertType,
  title: string,
  payload: Record<string, unknown> = {},
  severity: AlertSeverity = "warning",
  espai = ledgerId,
): Promise<number> {
  const written = await createAlert({
    type,
    ledgerId: espai,
    dedupKey: `${type}:${title}`,
    title,
    body: "",
    severity,
    situation: { day: null, amount: null },
    payload,
  });
  return written?.row.id ?? 0;
}

const read = async (id: number) => (await db.select().from(alerts).where(eq(alerts.id, id)))[0];
const seriesRow = async (id: number) =>
  (await db.select().from(recurringSeries).where(eq(recurringSeries.id, id)))[0];

function answer(id: number, what: string, body = "", who = editor) {
  return requestAs(who, `/e/casa/avisos/${id}/${what}`, {
    method: "POST",
    headers: {
      "HX-Request": "true",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
}

async function screen(query = "", who = editor): Promise<string> {
  const res = await requestAs(who, `/e/casa/avisos${query}`);
  expect(res.status).toBe(200);
  return res.text();
}

/** A bill eight days late, with the alert the daily check raises for it. */
async function missingBill(label = "Aigua") {
  const seriesId = await series(label, "-38.10", addDays(today, -8));
  await checkMissingBills(ledgerId);
  const [row] = await db
    .select()
    .from(alerts)
    .where(eq(alerts.dedupKey, `missing:${seriesId}`));
  return { seriesId, id: row?.id ?? 0 };
}

describe("the lists", () => {
  test("Pendents keeps the read ones, and leaves out what is over", async () => {
    const seen = await alert("projected_overdraft", "Vist");
    const gone = await alert("projected_overdraft", "Fora");
    const solved = await alert("projected_overdraft", "Passat");
    await db.update(alerts).set({ status: "read" }).where(eq(alerts.id, seen));
    await db.update(alerts).set({ status: "dismissed" }).where(eq(alerts.id, gone));
    await db.update(alerts).set({ status: "resolved" }).where(eq(alerts.id, solved));

    const pending = await screen();
    expect(pending).toContain(`id="avis-${seen}"`);
    expect(pending).not.toContain(`id="avis-${gone}"`);
    expect(pending).not.toContain(`id="avis-${solved}"`);

    const dismissed = await screen("?vista=descartats");
    expect(dismissed).toContain(`id="avis-${gone}"`);
    expect(dismissed).not.toContain(`id="avis-${seen}"`);

    // The old link showed the dismissed ones along with the rest.
    for (const query of ["?vista=tots", "?descartats=1"]) {
      const all = await screen(query);
      for (const id of [seen, gone, solved]) expect(all).toContain(`id="avis-${id}"`);
    }
  });

  test("an invented list is the one that waits", async () => {
    await alert("projected_overdraft", "Vist");
    expect(await screen("?vista=res")).toContain("Necessiten una decisió");
  });

  test("the urgent ones come first and say so without the colour", async () => {
    const urgent = await alert("projected_overdraft", "Descobert", {}, "critical");
    const later = await alert("recurring_amount_change", "Gas: puja");
    const html = await screen();
    expect(html.indexOf(`avis-${urgent}`)).toBeLessThan(html.indexOf(`avis-${later}`));
    expect(html).toContain('aria-label="Urgent"');
  });

  test("an overdraft says the day, the amount, the threshold and the bill", async () => {
    await alert("projected_overdraft", "Descobert", {
      breach_day: "2026-11-30",
      breach_amount: "-12.00",
      cause: "Lloguer",
    });
    const html = await screen();
    expect(html).toContain("Possible descobert el 30 de novembre");
    expect(html).toContain("−12,00");
    expect(html).toContain("100,00");
    expect(html).toContain("<b>Lloguer</b>");
  });

  test("a title that comes from the bank is escaped", async () => {
    await alert("projected_overdraft", "<script>x</script>");
    expect(await screen()).not.toContain("<script>x</script>");
  });
});

describe("the history line", () => {
  const say = (day: string) =>
    createAlert({
      type: "projected_overdraft",
      ledgerId,
      dedupKey: "overdraft",
      title: "Descobert",
      body: "",
      severity: "critical",
      situation: { day, amount: "-5.00" },
      payload: { breach_day: day, breach_amount: "-5.00" },
    });

  test("a changed forecast updates the one alert and keeps what it said", async () => {
    await say(addDays(today, 20));
    await say(addDays(today, 10));

    const rows = await db.select().from(alerts);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (!row) throw new Error("no hi ha avís");
    expect(episodeOf(row).before.map(({ day }) => day)).toEqual([addDays(today, 20)]);
    expect(await screen()).toContain("abans deia");
  });

  test("the same numbers again leave no history", async () => {
    await say(addDays(today, 20));
    await say(addDays(today, 20));
    expect(await screen()).not.toContain("abans deia");
  });
});

describe("opening and dismissing", () => {
  test("opening it is reading it", async () => {
    const id = await alert("projected_overdraft", "Descobert");
    const res = await answer(id, "obre");
    expect(res.headers.get("HX-Redirect")).toBe("/e/casa/previsio");
    expect((await read(id))?.status).toBe("read");
  });

  test("dismissing redraws the list and the count, and keeps the mail stamp", async () => {
    const id = await alert("projected_overdraft", "Descobert");
    const sentAt = new Date("2026-01-01T10:00:00Z");
    await db.update(alerts).set({ notifiedAt: sentAt }).where(eq(alerts.id, id));

    const html = await (await answer(id, "descarta")).text();
    expect(html).toContain("Cap avís pendent.");
    expect(html).toContain('id="comptador-avisos"');
    const row = await read(id);
    expect(row?.status).toBe("dismissed");
    expect(row?.notifiedAt).toEqual(sentAt);
  });

  test("the alert of another espai is a 404 for every answer", async () => {
    const id = await alert("recurring_missing", "Aliè", { series_id: 1 }, "info", otherId);
    for (const what of [
      "obre",
      "descarta",
      "import-nou",
      "puntual",
      "arribat",
      "espera",
      "no-recurrent",
    ]) {
      const res = await answer(id, what, "moviment=1");
      expect([what, res.status]).toEqual([what, 404]);
    }
    expect((await read(id))?.status).toBe("new");
  });
});

describe("a changed amount", () => {
  async function changed() {
    const seriesId = await series("Gas", "-45.00", addDays(today, 10));
    const id = await alert("recurring_amount_change", "Gas: puja", {
      series_id: seriesId,
      previous_amount: "-45.00",
      new_amount: "-60.00",
    });
    return { seriesId, id };
  }

  test("has two answers and no dismiss", async () => {
    const { id } = await changed();
    const html = await screen();
    expect(html).toContain("És el nou import");
    expect(html).toContain("És puntual");
    expect(html).not.toContain(`/avisos/${id}/descarta`);
  });

  test("«És el nou import» moves the recurrent and the forecast", async () => {
    const { seriesId, id } = await changed();
    expect((await answer(id, "import-nou")).status).toBe(200);
    expect((await seriesRow(seriesId))?.expectedAmount).toBe("-60.00");
    expect((await read(id))?.status).toBe("resolved");
    const events = (await expectedFlow(ledgerId, addDays(today, 15))).events;
    expect(events.map(({ amount }) => Number(amount))).toEqual([-60]);
  });

  test("«És puntual» leaves the recurrent as it was", async () => {
    const { seriesId, id } = await changed();
    expect((await answer(id, "puntual")).status).toBe(200);
    expect((await seriesRow(seriesId))?.expectedAmount).toBe("-45.00");
    expect((await read(id))?.status).toBe("dismissed");
  });

  test("answering twice is a conflict, not a second change", async () => {
    const { id } = await changed();
    await answer(id, "puntual");
    expect((await answer(id, "import-nou")).status).toBe(409);
  });
});

describe("the bills that have not arrived", () => {
  test("are one card, and are dismissed together", async () => {
    const water = await missingBill("Aigua");
    const light = await missingBill("Llum");
    const other = await alert("projected_overdraft", "Descobert");
    expect(await screen()).toContain("2 moviments previstos no han arribat");

    const res = await requestAs(editor, "/e/casa/avisos/no-arribats/descarta", {
      method: "POST",
      headers: { "HX-Request": "true" },
    });
    expect(res.status).toBe(200);
    expect((await read(water.id))?.status).toBe("dismissed");
    expect((await read(light.id))?.status).toBe("dismissed");
    expect((await read(other))?.status).toBe("new");
  });

  test("«Ja ha arribat…» offers what it could be, closest amount first", async () => {
    const { id } = await missingBill();
    const far = await movement("far", addDays(today, -6), "-90.00", "Botiga");
    const near = await movement("near", addDays(today, -5), "-40.00", "Aigues nou nom");
    const income = await movement("income", addDays(today, -5), "38.10", "Ingrés");

    const html = await (
      await requestAs(editor, `/e/casa/avisos/${id}/fragment/arribat`)
    ).text();
    const at = (movementId: number) => html.indexOf(`:${movementId}}`);
    expect(at(near)).toBeGreaterThan(-1);
    expect(at(far)).toBeGreaterThan(at(near));
    expect(at(income)).toBe(-1);
  });

  test("the chosen movement counts as the bill, and the next one follows it", async () => {
    const { id, seriesId } = await missingBill();
    const day = addDays(today, -5);
    const movementId = await movement("near", day, "-40.00");

    expect((await answer(id, "arribat", `moviment=${movementId}`)).status).toBe(200);
    expect((await read(id))?.status).toBe("resolved");
    expect((await seriesRow(seriesId))?.nextExpectedDate).toBe(addDays(day, 30));
    const linked = await db
      .select()
      .from(recurringOccurrences)
      .where(
        and(
          eq(recurringOccurrences.seriesId, seriesId),
          eq(recurringOccurrences.transactionId, movementId),
        ),
      );
    expect(linked).toHaveLength(1);
  });

  test("a movement of another espai cannot be the bill", async () => {
    const { id } = await missingBill();
    const movementId = await movement("near", addDays(today, -5), "-40.00");
    await db
      .update(transactions)
      .set({ ledgerId: otherId })
      .where(eq(transactions.id, movementId));
    expect((await answer(id, "arribat", `moviment=${movementId}`)).status).toBe(404);
    expect((await answer(id, "arribat", "moviment=res")).status).toBe(422);
    expect((await read(id))?.status).toBe("new");
  });

  test("«Espera una setmana més» is quiet for a week, and mails nothing again", async () => {
    const { id } = await missingBill();
    const sentAt = new Date("2026-01-01T10:00:00Z");
    await db.update(alerts).set({ notifiedAt: sentAt }).where(eq(alerts.id, id));

    expect((await answer(id, "espera")).status).toBe(200);
    await checkMissingBills(ledgerId, addDays(today, 6));
    expect((await read(id))?.status).toBe("dismissed");

    await checkMissingBills(ledgerId, addDays(today, 7));
    const back = await read(id);
    expect(back?.status).toBe("new");
    expect(back?.notifiedAt).toEqual(sentAt);
  });

  test("«Ja no és recurrent» takes it out of the forecast", async () => {
    const { id, seriesId } = await missingBill();
    expect((await answer(id, "no-recurrent")).status).toBe(200);
    const row = await seriesRow(seriesId);
    expect([row?.status, row?.includeInForecast]).toEqual(["dismissed", false]);
    expect((await read(id))?.status).toBe("resolved");
  });
});

describe("a viewer", () => {
  test("reads, and answers nothing", async () => {
    const { id, seriesId } = await missingBill();
    const html = await screen("", viewer);
    expect(html).toContain("no ha arribat");
    expect(html).not.toContain("Ja ha arribat");
    expect(html).not.toContain("/descarta");
    expect(html).not.toContain("/configuracio");

    for (const what of [
      "descarta",
      "import-nou",
      "puntual",
      "arribat",
      "espera",
      "no-recurrent",
    ]) {
      const res = await answer(id, what, "moviment=1", viewer);
      expect([what, res.status]).toEqual([what, 403]);
    }
    expect((await seriesRow(seriesId))?.status).toBe("active");
    const all = await requestAs(viewer, "/e/casa/avisos/no-arribats/descarta", {
      method: "POST",
    });
    expect(all.status).toBe(403);
    expect((await read(id))?.status).toBe("new");
  });

  test("sees an overdraft with its way to Previsió, and no dismiss", async () => {
    const id = await alert("projected_overdraft", "Descobert", {});
    const html = await screen("", viewer);
    expect(html).toContain(`/avisos/${id}/obre`);
    expect(html).not.toContain(`/avisos/${id}/descarta`);
  });
});
