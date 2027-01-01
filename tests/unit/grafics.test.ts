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
      kind: "personal",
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
      events: [
        {
          day: "2026-01-02",
          label: "Lloguer",
          amount: "-350.00",
          utilityId: null,
          isYearly: false,
          isContribution: false,
          categorySlug: null,
          categoryName: null,
          categoryColor: null,
          balanceAfter: "90.00",
        },
      ],
    };
    const data = payloadOf(ForecastChart(forecast)) as Record<string, unknown>;
    expect(Object.keys(data).toSorted()).toEqual(
      ["bills", "history", "points", "threshold"].toSorted(),
    );
    expect(data.bills).toEqual([
      { day: "2026-01-02", label: "Lloguer", amount: "−350,00\u00a0€" },
    ]);
    expect(graficsJs).toContain("dades.history");
    expect(graficsJs).toContain("dades.points");
    expect(graficsJs).toContain("dades.threshold");
    expect(graficsJs).toContain("dades.bills");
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

type ChartOptions = {
  series: { name: string }[];
  legend: { data: { name: string }[] };
  xAxis: { name?: string };
  yAxis: { scale?: boolean };
  tooltip: { formatter: (items: { axisValue: string }[]) => string };
};

/** Runs `grafics.js` against a stand-in page and returns the options ECharts got. */
function optionsFor(type: string, payload: unknown, width = 900): ChartOptions {
  const drawn: ChartOptions[] = [];
  const node = {
    clientHeight: 320,
    clientWidth: width,
    getAttribute: () => type,
    setAttribute() {},
    removeAttribute() {},
    querySelector: () => ({ textContent: JSON.stringify(payload) }),
  };
  const chart = {
    isDisposed: () => false,
    setOption: (o: ChartOptions) => drawn.push(o),
    resize() {},
    on() {},
  };
  const window = {
    Grafics: { dibuixaTots() {} },
    echarts: {
      init: () => chart,
      format: { encodeHTML: (text: string) => text.replaceAll("<", "&lt;") },
    },
    addEventListener() {},
    matchMedia: () => ({ addEventListener() {} }),
  };
  const document = {
    documentElement: {},
    addEventListener() {},
    querySelectorAll: () => [node],
  };
  const style = () => ({ getPropertyValue: () => "" });
  new Function("window", "document", "getComputedStyle", graficsJs)(window, document, style);
  window.Grafics.dibuixaTots();
  if (!drawn[0]) throw new Error("the chart was not drawn");
  return drawn[0];
}

describe("the forecast tooltip", () => {
  const days = Array.from({ length: 90 }, (_, i) =>
    new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
  );
  const bills = [
    { day: "2026-01-10", label: "Lloguer <b>", amount: "−350,00 €" },
    { day: "2026-01-10", label: "Aigua", amount: "−44,00 €" },
    { day: "2026-01-11", label: "Nòmina", amount: "+900,00 €" },
  ];
  const tooltipAt = (day: string, width: number) =>
    optionsFor(
      "previsio",
      {
        history: [],
        points: days.map((d) => ({ day: d, expected: 1, low: 1, high: 1 })),
        threshold: 0,
        bills,
      },
      width,
    ).tooltip.formatter([{ axisValue: day }]);

  test("names every bill of the day, escaped, and no other", () => {
    const text = tooltipAt("2026-01-10", 900);
    expect(text).toContain("Lloguer &lt;b>  −350,00 €");
    expect(text).toContain("Aigua");
    expect(text).not.toContain("Nòmina");
  });

  test("a day under the dot of a bill names it with its own date", () => {
    expect(tooltipAt("2026-01-12", 400)).toContain("11 gen. · Nòmina");
    expect(tooltipAt("2026-01-12", 1200)).not.toContain("Nòmina");
  });
});

describe("the forecast scale", () => {
  function forecastFrom(balance: number, threshold: number) {
    const options = optionsFor("previsio", {
      history: [
        { day: "2026-01-01", balance: balance + 1000 },
        { day: "2026-01-02", balance },
      ],
      points: [{ day: "2026-01-02", expected: balance, low: balance, high: balance }],
      threshold,
      bills: [],
    });
    return {
      drawn: options.series.some((s) => s.name === "Llindar"),
      inLegend: options.legend.data.some((d) => d.name === "Llindar"),
      corner: options.xAxis.name,
    };
  }

  test("a threshold far below the balance is named in the corner, not drawn", () => {
    const far = forecastFrom(50_000, 0);
    expect(far.drawn).toBe(false);
    expect(far.inLegend).toBe(false);
    expect(far.corner).toContain("Llindar");
  });

  test("a threshold the balance is near, or under, is drawn", () => {
    for (const balance of [400, -300, -5000]) {
      expect(forecastFrom(balance, 0)).toEqual({
        drawn: true,
        inLegend: true,
        corner: undefined,
      });
    }
  });

  test("bars keep starting at zero", () => {
    const monthly = optionsFor("mensual", [{ periode: "2026-01", income: 5000 }]);
    expect(monthly.yAxis.scale).toBeUndefined();
  });
});
