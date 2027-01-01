/**
 * Analytics schemas.
 *
 * Nothing is written here: only the view parameters are validated.
 */

import { z } from "zod/v4";

import { addDays, addMonths, daysBetween } from "../../lib/time.ts";

export const dashboardSchema = z.object({
  horitzo: z.enum(["30", "90"]).catch("90").transform(Number),
});

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .or(z.literal(""))
  .transform((v) => (v ? v : null));

/** What the money diagram has open. A tag's name cannot have a comma, so one list fits. */
export const flowSchema = z
  .object({
    sortida: z.string().max(60).nullable().catch(null).default(null),
    etiquetes: z
      .string()
      .max(400)
      .catch("")
      .default("")
      .transform((v) => [
        ...new Set(
          v
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean),
        ),
      ]),
  })
  .transform(({ sortida, etiquetes }) => ({ outlet: sortida, tags: etiquetes }));

export type FlowChoice = z.infer<typeof flowSchema>;

const blankToUndefined = (value: unknown) =>
  value === "" || value === undefined || value === null ? undefined : value;

/**
 * The report filters.
 *
 * The keys are the wire format (`des`, `fins`, `mesos`, `criteri`: what the
 * form and `reportFiltersToQuery()` send) and are translated to the code's
 * names in the transform. They were once renamed along with the identifiers,
 * and from then on «Fins a» and «Mesos» were silently ignored.
 *
 * `criteri` says which control is in force. An old link with only `des` or
 * `fins` is still a date range.
 */
export const reportFiltersSchema = z
  .object({
    des: isoDate,
    fins: isoDate,
    mesos: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(60).default(12)),
    criteri: z.preprocess(blankToUndefined, z.enum(["mesos", "any", "dates"]).optional()),
    desglos: z.enum(["categoria", "comerc"]).catch("categoria"),
    /** The Categories tab, which shares the period and has two choices of its own. */
    tab: z.enum(["categories"]).nullable().catch(null).default(null),
    sentit: z.enum(["despeses", "ingressos"]).catch("despeses"),
    /** The category whose detail is open. 0 is what has no category. */
    categoria: z.coerce.number().int().min(0).nullable().catch(null).default(null),
  })
  .transform(({ des, fins, mesos, criteri, desglos, tab, sentit, categoria }) => ({
    tab,
    direction: sentit,
    category: categoria,
    breakdown: desglos,
    des,
    to: fins,
    months: mesos,
    criterion: criteri ?? (des !== null || fins !== null ? "dates" : "mesos"),
  }));

export type ReportFilters = z.infer<typeof reportFiltersSchema>;

export function reportFiltersToQuery(f: ReportFilters, flow?: FlowChoice): string {
  const p = new URLSearchParams();
  if (f.criterion === "dates") {
    if (f.des) p.set("des", f.des);
    if (f.to) p.set("fins", f.to);
  } else if (f.criterion === "mesos" && f.months !== 12) {
    p.set("mesos", String(f.months));
  }
  p.set("criteri", f.criterion);
  if (f.breakdown !== "categoria") p.set("desglos", f.breakdown);
  if (f.tab) {
    p.set("tab", f.tab);
    if (f.direction !== "despeses") p.set("sentit", f.direction);
    if (f.category !== null) p.set("categoria", String(f.category));
  }
  if (flow?.outlet) p.set("sortida", flow.outlet);
  if (flow && flow.tags.length > 0) p.set("etiquetes", flow.tags.join(","));
  const q = p.toString();
  return q ? `?${q}` : "";
}

/**
 * The dates a report covers.
 *
 * «Any» is January up to the last complete month; in January that range is
 * empty and the totals are zero. «Mesos» is the last complete months: on 10 Dec 2026, twelve months is
 * 1 Dec 2025 through 30 Nov 2026. The open month is not in this range, so
 * the totals, the averages and the downloads leave it out. An explicit
 * `des`/`fins` wins, including an old link that never sent `criteri`.
 *
 * The page and both downloads go through here, so what you download is what
 * you are looking at.
 */
export function reportRange(filters: ReportFilters, today: string): [string, string] {
  if (filters.criterion === "dates") {
    return [filters.des ?? addDays(today, -filters.months * 31), filters.to ?? today];
  }

  const endMonth = addMonths(today.slice(0, 7), -1);
  if (filters.criterion === "any") {
    return [`${today.slice(0, 4)}-01-01`, addDays(`${today.slice(0, 7)}-01`, -1)];
  }
  const startMonth = addMonths(endMonth, -(filters.months - 1));
  return [`${startMonth}-01`, addDays(`${addMonths(endMonth, 1)}-01`, -1)];
}

/**
 * What a period is compared with: as long, and right before. «Aquest any»
 * takes the same months of last year instead, so that a January is not
 * measured against a December.
 */
export function previousRange(
  filters: ReportFilters,
  [from, to]: [string, string],
): [string, string] {
  if (filters.criterion === "dates") {
    const until = addDays(from, -1);
    return [addDays(until, -daysBetween(from, to)), until];
  }
  const back = filters.criterion === "any" ? 12 : filters.months;
  const end = addMonths(to.slice(0, 7), -back);
  return [`${addMonths(from.slice(0, 7), -back)}-01`, addDays(`${addMonths(end, 1)}-01`, -1)];
}

/**
 * The month that is still open, when the preset is «mesos» or «any».
 *
 * It is drawn on the chart and flagged so the result line does not treat it
 * as a finished month. A date range has none: the person asked for those
 * days, partial or not.
 */
export function openMonth(
  filters: ReportFilters,
  today: string,
): { periode: string; inProgress: true } | null {
  if (filters.criterion === "dates") return null;
  return { periode: today.slice(0, 7), inProgress: true };
}

export const forecastSchema = z.object({
  horitzo: z.coerce.number().int().min(7).max(365).default(90),
});

/** `?mes=2026-10`. Anything else shows the last closed month. */
export const predictabilitySchema = z.object({
  mes: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional()
    .catch(undefined),
});
