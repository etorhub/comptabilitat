/**
 * Chart payload keys must match what `public/grafics.js` reads.
 *
 * When the TypeScript side was renamed to English, the client kept Catalan
 * keys (`ingressos`, `historic`, …). Charts drew empty series with no error.
 * This test pins both ends of that contract.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { ForecastChart, MonthlyChart } from "../../src/routes/analytics/analytics.fragment.ts";
import { SavingsChart } from "../../src/routes/savings/savings.fragment.ts";
import { UtilityChart } from "../../src/routes/utilities/utilities.fragment.ts";
import type { Forecast } from "../../src/services/forecast.ts";

const graficsJs = readFileSync(join(import.meta.dir, "../../public/grafics.js"), "utf8");

function payloadOf(html: { toString(): string }): unknown {
  const text = String(html);
  const match = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(text);
  if (!match?.[1]) throw new Error("chart fragment has no JSON payload");
  return JSON.parse(match[1]);
}

describe("grafics contract", () => {
  test("monthly chart keys are the ones grafics.js reads", () => {
    const data = payloadOf(
      MonthlyChart([
        {
          periode: "2026-01",
          income: "100.00",
          expenses: "70.00",
          fixedExpenses: "40.00",
          variableExpenses: "30.00",
          cleaned: "30.00",
        },
      ]),
    ) as Record<string, number | string>[];

    expect(data[0]).toEqual({
      periode: "2026-01",
      income: 100,
      fixedExpenses: 40,
      variableExpenses: 30,
      cleaned: 30,
    });
    expect(graficsJs).toContain("d.income");
    expect(graficsJs).toContain("d.fixedExpenses");
    expect(graficsJs).toContain("d.variableExpenses");
    expect(graficsJs).toContain("d.cleaned");
    expect(graficsJs).toContain("d.inProgress");
    expect(graficsJs).not.toContain("d.ingressos");
    expect(graficsJs).not.toContain("d.despesesFixes");
  });

  test("the forecast chart keys are the ones grafics.js reads", () => {
    const forecast: Forecast = {
      ledgerId: 1,
      ledgerName: "Personal",
      currency: "EUR",
      openingBalance: "100.00",
      threshold: "0.00",
      horizonDays: 30,
      dailySpend: "0.00",
      highDailySpend: "25.00",
      confirmedTotal: "0.00",
      habitualSpend: "0.00",
      finalBalance: "90.00",
      range: { low: "85.00", high: "95.00" },
      impliedOpening: "100.00",
      lowPoint: null,
      nextIncome: null,
      firstOverdraft: null,
      firstOverdraftAmount: null,
      history: [{ day: "2026-01-01", balance: "100.00" }],
      points: [
        {
          day: "2026-01-02",
          expected: "90.00",
          low: "85.00",
          high: "95.00",
        },
      ],
      events: [],
    };
    const data = payloadOf(ForecastChart(forecast)) as Record<string, unknown>;
    expect(Object.keys(data).toSorted()).toEqual(
      ["billDays", "history", "points", "threshold"].toSorted(),
    );
    expect(graficsJs).toContain("dades.history");
    expect(graficsJs).toContain("dades.points");
    expect(graficsJs).toContain("dades.threshold");
    expect(graficsJs).toContain("dades.billDays");
    expect(graficsJs).not.toContain("dades.historic");
    expect(graficsJs).not.toContain("dades.punts");
  });

  test("the savings chart keys are the ones grafics.js reads", () => {
    const data = payloadOf(
      SavingsChart({
        goalMonth: {
          month: "2026-11",
          goal: "1200.00",
          saved: "1440.22",
          challengesMet: 0,
          stamped: false,
          standing: null,
        },
        projection: null,
        points: [
          { day: "2026-11-17", real: "1450.00", expected: null, low: null, high: null },
          {
            day: "2026-11-18",
            real: "1440.22",
            expected: "1440.22",
            low: "1440.22",
            high: "1440.22",
          },
        ],
      }),
    ) as { goal: number; points: Record<string, unknown>[] };

    expect(data.goal).toBe(1200);
    expect(data.points[0]).toEqual({
      day: "2026-11-17",
      real: 1450,
      expected: null,
      low: null,
      high: null,
    });
    for (const key of ["dades.goal", "dades.points", "p.real", 'camp("expected")', "p.low"]) {
      expect(graficsJs).toContain(key);
    }
  });

  test("the utility chart keys are the ones grafics.js reads", () => {
    const bill = { quantity: "331", energy: null, isOneOff: false };
    const chart = UtilityChart({
      id: "g",
      utility: {
        categoryId: 1,
        slug: "subministraments-electricitat",
        name: "Electricitat",
        unit: "kWh",
        alertPct: 25,
        every: 1,
        bills: [
          { ...bill, id: 1, day: "2025-12-05", amount: "61.90" },
          { ...bill, id: 2, day: "2026-12-05", amount: "85.43" },
        ],
        company: "",
        last: null,
        year: { now: "85.43", before: "61.90" },
        coming: [
          {
            day: "2027-01-05",
            amount: "84.07",
            low: "77.00",
            high: "91.00",
            basis: "adjusted",
            base: "74.00",
            baseDay: "2026-01-05",
            trend: 0.136,
          },
        ],
        margin: 0.08,
      },
      today: "2026-12-10",
      what: "euros",
      height: 220,
      ahead: 1,
    });
    const data = payloadOf(chart) as { unit: string; points: Record<string, unknown>[] };

    expect(data.unit).toBe("€");
    expect(data.points).toEqual([
      { day: "2026-12-05", now: 85.43, before: 61.9, expected: null, low: null, high: null },
      { day: "2027-01-05", now: null, before: null, expected: 84.07, low: 77, high: 91 },
    ]);
    for (const key of ["dades.unit", 'camp("now")', 'camp("before")', 'camp("expected")']) {
      expect(graficsJs).toContain(key);
    }
  });
});
