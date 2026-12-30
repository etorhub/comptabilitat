import { describe, expect, test } from "bun:test";

import { greeting, recentDay, syncedAt } from "../../src/lib/format.ts";
import { groupAlerts } from "../../src/services/overview.ts";

describe("pending alerts", () => {
  test("missing bills share a line that starts at the earliest one", () => {
    const missing = (title: string, day: string) => ({
      type: "recurring_missing" as const,
      title,
      payload: { expected_date: day },
    });
    expect(
      groupAlerts([
        missing("Endesa", "2026-12-03"),
        missing("Netflix", "2026-11-30"),
        {
          type: "projected_overdraft",
          title: "Descobert",
          payload: { breach_day: "2026-12-22", breach_amount: "-2.01" },
        },
      ]),
    ).toEqual([
      {
        type: "recurring_missing",
        title: "Endesa",
        count: 2,
        day: "2026-11-30",
        amount: null,
      },
      {
        type: "projected_overdraft",
        title: "Descobert",
        count: 1,
        day: "2026-12-22",
        amount: "-2.01",
      },
    ]);
  });
});

describe("the header of Inici", () => {
  test("reads the clock in Europe/Madrid", () => {
    // 04:30 UTC is 05:30 there in winter; 05:30 UTC is 06:30.
    expect(greeting(new Date("2026-12-10T04:30:00Z"))).toBe("Bon vespre");
    expect(greeting(new Date("2026-12-10T05:30:00Z"))).toBe("Bon dia");
    expect(greeting(new Date("2026-12-10T13:00:00Z"))).toBe("Bona tarda");
    expect(greeting(new Date("2026-12-10T19:00:00Z"))).toBe("Bon vespre");
  });

  test("says when the bank was last read", () => {
    const today = "2026-12-10";
    expect(syncedAt(new Date("2026-12-10T05:30:00Z"), today)).toBe("avui a les 06:30");
    // Past midnight in Madrid, still the day before in UTC.
    expect(syncedAt(new Date("2026-12-09T23:10:00Z"), today)).toBe("avui a les 00:10");
    expect(syncedAt(new Date("2026-12-09T00:15:00Z"), today)).toBe("ahir a la 01:15");
    expect(recentDay("2026-12-08", today)).toBe("8 des.");
  });
});
