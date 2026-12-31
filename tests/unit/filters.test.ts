/**
 * The filter schemas read the names the forms send.
 *
 * `8688f24` renamed identifiers to English and took a few wire keys with them:
 * the forms kept sending `fins` and `mesos`, the schemas read `to` and
 * `months`, and «Fins a» and «Mesos» were ignored without a word. Each case
 * here goes through the query the page itself writes.
 */

import { describe, expect, test } from "bun:test";

import {
  openMonth,
  reportFiltersSchema,
  reportFiltersToQuery,
  reportRange,
} from "../../src/routes/analytics/analytics.schema.ts";
import {
  transactionFiltersSchema,
  transactionFiltersToQuery,
} from "../../src/routes/transactions/transactions.schema.ts";

const fromQuery = (q: string) => Object.fromEntries(new URLSearchParams(q.replace(/^\?/, "")));

describe("the report filters", () => {
  test("read des, fins and mesos", () => {
    const f = reportFiltersSchema.parse({ des: "2026-07-01", fins: "2026-07-31", mesos: "24" });
    expect(f).toEqual({
      des: "2026-07-01",
      to: "2026-07-31",
      months: 24,
      criterion: "dates",
      breakdown: "categoria",
      tab: null,
      direction: "despeses",
      category: null,
    });
  });

  test("what the page writes is what it reads back", () => {
    const dates = reportFiltersSchema.parse({
      des: "2026-01-01",
      fins: "2026-06-30",
      criteri: "dates",
    });
    const datesQuery = reportFiltersToQuery(dates);
    expect(datesQuery).toBe("?des=2026-01-01&fins=2026-06-30&criteri=dates");
    expect(reportFiltersSchema.parse(fromQuery(datesQuery))).toEqual(dates);

    const months = reportFiltersSchema.parse({ mesos: "6", criteri: "mesos" });
    const monthsQuery = reportFiltersToQuery(months);
    expect(monthsQuery).toBe("?mesos=6&criteri=mesos");
    expect(reportFiltersSchema.parse(fromQuery(monthsQuery))).toEqual(months);
  });

  test("twelve months are the last twelve complete ones", () => {
    const filters = reportFiltersSchema.parse({ mesos: "12" });
    expect(reportRange(filters, "2026-12-10")).toEqual(["2025-12-01", "2026-11-30"]);

    const open = openMonth(filters, "2026-12-10");
    expect(open).toEqual({ periode: "2026-12", inProgress: true });
    // The total stops the day before the open month, so December is not in it.
    expect(reportRange(filters, "2026-12-10")[1] < `${open?.periode}-01`).toBe(true);
  });

  test("an explicit range wins over mesos", () => {
    const filters = reportFiltersSchema.parse({
      des: "2026-07-01",
      fins: "2026-07-31",
      mesos: "12",
    });
    expect(filters.criterion).toBe("dates");
    expect(reportRange(filters, "2026-12-10")).toEqual(["2026-07-01", "2026-07-31"]);
    expect(openMonth(filters, "2026-12-10")).toBeNull();
  });

  test("the export query uses that same range", () => {
    const filters = reportFiltersSchema.parse({ mesos: "6" });
    const again = reportFiltersSchema.parse(fromQuery(reportFiltersToQuery(filters)));
    expect(reportRange(again, "2026-12-10")).toEqual(["2026-06-01", "2026-11-30"]);
    expect(reportRange(again, "2026-12-10")).toEqual(reportRange(filters, "2026-12-10"));
  });
});

describe("the transaction filters", () => {
  test("read fins", () => {
    expect(transactionFiltersSchema.parse({ fins: "2026-07-31" }).to).toBe("2026-07-31");
  });

  test("what the page writes is what it reads back", () => {
    const f = transactionFiltersSchema.parse({
      cerca: "glovo",
      des: "2026-07-01",
      fins: "2026-07-31",
      categoria: "3",
      sense_traspassos: "1",
    });
    expect(transactionFiltersSchema.parse(fromQuery(transactionFiltersToQuery(f)))).toEqual(f);
  });
});
