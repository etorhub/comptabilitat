import { describe, expect, test } from "bun:test";

import {
  reportFiltersSchema,
  reportRange,
  openMonth,
  previousRange,
} from "../../src/routes/analytics/analytics.schema.ts";
import { monthsInRange, periodFigures, type MonthlyPoint } from "../../src/services/reports.ts";

const point = (
  periode: string,
  income: string,
  fixed: string,
  variable: string,
): MonthlyPoint => ({
  periode,
  income,
  expenses: (Number(fixed) + Number(variable)).toFixed(2),
  fixedExpenses: fixed,
  variableExpenses: variable,
  cleaned: "0.00",
});

describe("report period", () => {
  test("12 mesos is twelve complete months and leaves the open one out", () => {
    const filters = reportFiltersSchema.parse({});
    const range = reportRange(filters, "2026-12-10");
    expect(range).toEqual(["2025-12-01", "2026-11-30"]);
    expect(monthsInRange(...range)).toBe(12);
    expect(openMonth(filters, "2026-12-10")?.periode).toBe("2026-12");
  });

  test("Aquest any runs from January to the last complete month", () => {
    const filters = reportFiltersSchema.parse({ criteri: "any" });
    expect(reportRange(filters, "2026-12-10")).toEqual(["2026-01-01", "2026-11-30"]);
    expect(monthsInRange(...reportRange(filters, "2026-01-10"))).toBe(0);
  });

  test("each period is compared with one as long", () => {
    const compared = (query: Record<string, string>) => {
      const filters = reportFiltersSchema.parse(query);
      return previousRange(filters, reportRange(filters, "2026-12-10"));
    };
    expect(compared({ mesos: "3" })).toEqual(["2026-06-01", "2026-08-31"]);
    expect(compared({ criteri: "any" })).toEqual(["2025-01-01", "2025-11-30"]);
    expect(compared({ des: "2026-07-01", fins: "2026-07-31" })).toEqual([
      "2026-05-31",
      "2026-06-30",
    ]);
  });

  test("a custom range replaces the preset", () => {
    const filters = reportFiltersSchema.parse({
      des: "2026-07-01",
      fins: "2026-07-31",
      mesos: "3",
    });
    expect(filters.criterion).toBe("dates");
    expect(openMonth(filters, "2026-12-10")).toBeNull();
  });

  test("the figures skip the open month and split fixed from variable", () => {
    const figures = periodFigures(
      [
        point("2026-10", "1000.00", "300.00", "200.00"),
        point("2026-11", "1000.00", "300.00", "100.00"),
        { ...point("2026-12", "999.00", "999.00", "999.00"), inProgress: true },
      ],
      "2026-10-01",
      "2026-11-30",
    );
    expect(figures).toMatchObject({
      months: 2,
      income: "2000.00",
      expenses: "900.00",
      fixedExpenses: "600.00",
      variableExpenses: "300.00",
      saving: "1100.00",
      savingPerMonth: "550.00",
      savingRate: 55,
    });
  });

  test("no income means no savings rate", () => {
    expect(periodFigures([], "2026-01-01", "2026-01-31").savingRate).toBeNull();
  });
});
