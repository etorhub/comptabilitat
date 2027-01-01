/**
 * Transaction schemas.
 */

import { z } from "zod/v4";

import { money, parseFormAmount } from "../../lib/money.ts";
import { OPERATION_TYPES, type OperationType } from "../../services/concept.ts";
import type { ParsedQuery } from "../../services/search-query.ts";
import type { TransactionsFilters } from "../../services/transactions.ts";

export const PER_PAGE = 50;
/** A period is one screen; this only stops an enormous one. */
export const PERIOD_LIMIT = 500;

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La data ha de ser AAAA-MM-DD")
  .optional()
  .or(z.literal(""))
  .transform((v) => (v ? v : null));

const optionalId = z
  .union([z.literal(""), z.coerce.number().int().positive()])
  .optional()
  .transform((value) => (value === "" || value === undefined ? null : value));

/** An amount without its sign. Anything that is not one is no filter, not an error. */
const amount = z
  .string()
  .regex(/^\d{1,12}([.,]\d{1,2})?$/)
  .transform((v) => v.replace(",", "."))
  .nullable()
  .default(null)
  .catch(null);

const checkbox = z
  .union([z.literal("1"), z.literal("on"), z.literal("true")])
  .optional()
  .transform((v) => v !== undefined);

const typeSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v): OperationType[] => {
    const rawValues = v === undefined ? [] : Array.isArray(v) ? v : [v];
    const valid = new Set<OperationType>(OPERATION_TYPES);
    return [
      ...new Set(rawValues.filter((x): x is OperationType => valid.has(x as OperationType))),
    ];
  });

const cardSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v): string[] => {
    const rawValues = v === undefined ? [] : Array.isArray(v) ? v : [v];
    return [...new Set(rawValues.filter((x) => /^\d{4}$/.test(x)))];
  });

/**
 * The transaction filters.
 *
 * The keys are the wire format, the names the form and
 * `transactionFiltersToQuery()` send. `fins` is translated to `to` in the
 * transform: it was once renamed along with the identifiers, and from then on
 * «Fins a» was silently ignored. (`type` and `card` arrive already mapped from
 * the repeated `tipus` and `targeta`: see `filtersQuery()`.)
 */
export const transactionFiltersSchema = z
  .object({
    cerca: z.string().trim().max(200).default(""),
    des: date,
    fins: date,
    compte: optionalId,
    categoria: optionalId,
    comerc: optionalId,
    import_min: amount,
    import_max: amount,
    etiqueta: z
      .string()
      .trim()
      .max(40)
      .optional()
      .or(z.literal(""))
      .transform((v) => (v ? v : null)),
    type: typeSchema,
    card: cardSchema,
    sense_classificar: checkbox,
    revisio: checkbox,
    /** Tots lists the paired transfers too. A link from a figure that leaves them out says so. */
    sense_traspassos: checkbox,
    /** Money in or money out. Absent means both. */
    sentit: z.enum(["ingressos", "despeses"]).nullable().catch(null).default(null),
    recurrents: checkbox,
    /** "tot" is all of history, which an address without dates is not. */
    periode: z.enum(["tot"]).nullable().catch(null).default(null),
    /** The Transferències tab is the same filters over another list. */
    vista: z.enum(["transferencies"]).nullable().catch(null).default(null),
    pagina: z.coerce.number().int().min(0).default(0),
  })
  .transform(({ fins, ...rest }) => ({ ...rest, to: fins }));

/** `?moviment=12`: open its detail. Anything else opens nothing. */
export const openMovementSchema = z.coerce
  .number()
  .int()
  .positive()
  .optional()
  .catch(undefined);

/**
 * The query string as the schema reads it: `tipus` and `targeta` are repeated
 * checkboxes, and only `queries()` sees every value.
 */
export function filtersQuery(c: {
  req: { query: () => Record<string, string>; queries: (k: string) => string[] | undefined };
}): Record<string, string | string[]> {
  let q: Record<string, string | string[]> = c.req.query();
  const type = c.req.queries("tipus") ?? [];
  if (type.length > 0) q = { ...q, type };
  const card = c.req.queries("targeta") ?? [];
  if (card.length > 0) q = { ...q, card };
  return q;
}

export type TransactionFilters = z.infer<typeof transactionFiltersSchema>;

/** The filters a typed query stands for. */
export function filtersOfQuery(query: ParsedQuery): TransactionFilters {
  const params: Record<string, string | string[]> = {};
  for (const [key, value] of query.params) {
    // The two that the page reads as repeated ones.
    if (key === "tipus") params.type = [value];
    else if (key === "targeta") params.card = [value];
    else params[key] = value;
  }
  return transactionFiltersSchema.parse(params);
}

/** Catalan labels for the filter bar. */
export const OPERATION_TYPE_LABELS: { value: OperationType; text: string }[] = [
  { value: "targeta", text: "Targeta" },
  { value: "transferencia", text: "Transferència" },
  { value: "bizum", text: "Bizum" },
  { value: "rebut", text: "Rebut" },
  { value: "altres", text: "Altres" },
];

/**
 * Where the list starts. With no period and no search, the current month; a
 * search looks across all history, and so does `periode=tot`. This default is never written to the URL,
 * so a bookmark of the screen keeps meaning "this month". Transfers are few:
 * their tab starts in January.
 */
export function periodStart(f: TransactionFilters, today: string): string | null {
  if (f.des !== null) return f.des;
  if (f.to !== null || f.cerca !== "" || f.periode === "tot") return null;
  return f.vista === "transferencies"
    ? `${today.slice(0, 4)}-01-01`
    : `${today.slice(0, 7)}-01`;
}

/** What the list, its sum and the CSV all ask for, so they cannot disagree. */
export function listFilters(
  f: TransactionFilters,
  today: string,
): Omit<TransactionsFilters, "limit" | "offset"> {
  return {
    accountId: f.compte,
    dateFrom: periodStart(f, today),
    dateTo: f.to,
    categoryIds: f.categoria === null ? [] : [f.categoria],
    merchantId: f.comerc,
    amountMin: f.import_min,
    amountMax: f.import_max,
    search: f.cerca,
    tag: f.etiqueta,
    operationType: f.type,
    cards: f.card,
    onlyReview: f.revisio,
    onlyUnclassified: f.sense_classificar,
    includeTransfers: !f.sense_traspassos || f.vista === "transferencies",
    onlyTransfers: f.vista === "transferencies",
    direction: f.sentit,
    onlyRecurring: f.recurrents,
  };
}

export function transactionFiltersToQuery(f: TransactionFilters): string {
  const p = new URLSearchParams();
  if (f.vista) p.set("vista", f.vista);
  if (f.cerca) p.set("cerca", f.cerca);
  if (f.des) p.set("des", f.des);
  if (f.to) p.set("fins", f.to);
  if (f.compte !== null) p.set("compte", String(f.compte));
  if (f.categoria !== null) p.set("categoria", String(f.categoria));
  if (f.comerc !== null) p.set("comerc", String(f.comerc));
  if (f.import_min !== null) p.set("import_min", f.import_min);
  if (f.import_max !== null) p.set("import_max", f.import_max);
  if (f.etiqueta) p.set("etiqueta", f.etiqueta);
  for (const t of f.type) p.append("tipus", t);
  for (const t of f.card) p.append("targeta", t);
  if (f.sense_classificar) p.set("sense_classificar", "1");
  if (f.revisio) p.set("revisio", "1");
  if (f.sense_traspassos) p.set("sense_traspassos", "1");
  if (f.sentit) p.set("sentit", f.sentit);
  if (f.recurrents) p.set("recurrents", "1");
  // Said only while it changes something: a date or a search already say more.
  if (f.periode && !f.des && !f.to) p.set("periode", f.periode);
  if (f.pagina > 0) p.set("pagina", String(f.pagina));
  const q = p.toString();
  return q ? `?${q}` : "";
}

/** How many comerços this visit has already accepted. Absent means zero. */
const fets = z.coerce.number().int().min(0).default(0);

/** The comerç that should be focused after this one leaves. Absent means the first. */
const seguent = z
  .string()
  .optional()
  .transform((value) => (value !== undefined && /^[mt]-\d+$/.test(value) ? value : ""));

/** Accept one comerç from Per revisar. */
export const acceptReviewSchema = z.object({
  clau: z.string().regex(/^[mt]-\d+$/),
  category_id: z.coerce.number().int().positive(),
  /** Absent means the rule is saved. "0" categorises the pending rows only. */
  recorda_comerc: z
    .union([z.literal("0"), z.literal("false")])
    .optional()
    .transform((v) => v === undefined),
  nom_comerc: z
    .string()
    .trim()
    .max(200, "Com a molt 200 caràcters")
    .optional()
    .or(z.literal(""))
    .transform((v) => v ?? ""),
  tambe: checkbox,
  fets,
  seguent,
});

/** Accept every row that already has a proposal. */
export const acceptProposalsSchema = z.object({
  fets,
});

/** The signed snapshot from the bulk-accept toast. */
export const undoReviewSchema = z.object({
  testimoni: z.string().min(1),
  fets,
});

/**
 * "Crea i aplica": a new leaf under a top-level parent, then the same accept
 * as the menu. The parent supplies the colour and the kind.
 */
export const createAndApplySchema = z
  .object({
    nom: z.string().trim().min(1, "Cal un nom").max(120, "Com a molt 120 caràcters"),
    pare: z.coerce.number().int().positive(),
    origen: z.enum(["revisio", "moviment"]),
    clau: z
      .string()
      .optional()
      .or(z.literal(""))
      .transform((value) => value ?? ""),
    moviment: optionalId,
    recorda_comerc: z
      .union([z.literal("0"), z.literal("false")])
      .optional()
      .transform((value) => value === undefined),
    nom_comerc: z
      .string()
      .trim()
      .max(200)
      .optional()
      .or(z.literal(""))
      .transform((value) => value ?? ""),
    tambe: checkbox,
    fets,
    seguent,
  })
  .superRefine((data, ctx) => {
    if (data.origen === "revisio" && !/^[mt]-\d+$/.test(data.clau)) {
      ctx.addIssue({ code: "custom", message: "Cal un comerç", path: ["clau"] });
    }
    if (data.origen === "moviment" && data.moviment === null) {
      ctx.addIssue({ code: "custom", message: "Cal un moviment", path: ["moviment"] });
    }
  });

/** Category change of a transaction from the row. */
export const categorizeSchema = z.object({
  category_id: z
    .union([z.literal(""), z.coerce.number().int().positive()])
    .transform((v) => (v === "" ? null : v)),
  /** Whether it should also be remembered for the whole merchant. */
  recorda_comerc: z
    .union([z.literal("0"), z.literal("false")])
    .optional()
    .transform((v) => v === undefined),
});

/** Bulk classification: the ticked checkboxes of the table. */
export const bulkCategorizeSchema = z.object({
  transaction: z.union([z.string(), z.array(z.string())]).transform((v, ctx) => {
    const rawValues = Array.isArray(v) ? v : [v];
    const ids = rawValues
      .map((x) => Number.parseInt(x, 10))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      ctx.addIssue({ code: "custom", message: "No hi ha cap moviment triat" });
    }
    return ids;
  }),
  category_id: z
    .union([z.literal(""), z.coerce.number().int().positive()])
    .transform((v) => (v === "" ? null : v)),
  recorda_comerc: z
    .union([z.literal("0"), z.literal("false")])
    .optional()
    .transform((v) => v === undefined),
});

/** Adding or removing a tag from the row. */
export const tagMutationSchema = z.object({
  etiqueta: z
    .string({ error: "Cal un nom d'etiqueta" })
    .trim()
    .min(1, "Cal un nom d'etiqueta")
    .max(40, "L'etiqueta pot tenir com a molt 40 caràcters")
    .refine((v) => !v.includes(","), "L'etiqueta no pot dur comes")
    .transform((v) => v.replace(/\s+/g, " ")),
});

/** Adding a tag from the row form (field with its own name). */
export const tagAddRowSchema = z.object({
  nova_etiqueta: z
    .string({ error: "Cal un nom d'etiqueta" })
    .trim()
    .min(1, "Cal un nom d'etiqueta")
    .max(40, "L'etiqueta pot tenir com a molt 40 caràcters")
    .refine((v) => !v.includes(","), "L'etiqueta no pot dur comes")
    .transform((v) => v.replace(/\s+/g, " ")),
});

/** Bulk tag: checkboxes + the bar's field. */
export const bulkTagSchema = z.object({
  transaction: z.union([z.string(), z.array(z.string())]).transform((v, ctx) => {
    const rawValues = Array.isArray(v) ? v : [v];
    const ids = rawValues
      .map((x) => Number.parseInt(x, 10))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      ctx.addIssue({ code: "custom", message: "No hi ha cap moviment triat" });
    }
    return ids;
  }),
  etiqueta_bloc: z
    .string({ error: "Cal un nom d'etiqueta" })
    .trim()
    .min(1, "Cal un nom d'etiqueta")
    .max(40, "L'etiqueta pot tenir com a molt 40 caràcters")
    .refine((v) => !v.includes(","), "L'etiqueta no pot dur comes")
    .transform((v) => v.replace(/\s+/g, " ")),
});

/** The alias that hides the bank's concept. Clearing it shows it again. */
export const maskSchema = z.object({
  display_description: z
    .string()
    .trim()
    .max(200, "Com a molt 200 caràcters")
    .transform((v) => (v === "" ? null : v)),
});

/**
 * The date reports use for this transaction. Empty means “follow the rule
 * again” (late salary may shift to the next month).
 */
/** The panel's note. Empty clears it. */
export const noteSchema = z.object({
  nota: z.string().trim().max(500, "Com a molt 500 caràcters"),
});

/** Whether the reports leave this movement out. */
export const excludeSchema = z.object({
  exclou: z.enum(["0", "1"]).transform((value) => value === "1"),
});

/** What covers an expense. Without an amount, as much as the two allow. */
export const coverSchema = z.object({
  ingres: z.coerce.number().int().positive().max(2_147_483_647),
  import_cobert: z
    .string()
    .trim()
    .max(20)
    .default("")
    .transform((v, ctx) => {
      if (v === "") return null;
      const parsed = parseFormAmount(v);
      if (parsed === null || money(parsed).isZero()) {
        ctx.addIssue({ code: "custom", message: "L'import no és vàlid" });
        return z.NEVER;
      }
      return parsed;
    }),
});

export const uncoverSchema = z.object({
  cobertura: z.coerce.number().int().positive().max(2_147_483_647),
});

export const reportingDateSchema = z.object({
  data_comptabilitat: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .pipe(
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "La data no és vàlida")
        .nullable(),
    ),
});
