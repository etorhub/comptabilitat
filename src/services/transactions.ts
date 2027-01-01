/**
 * Transactions: query, view and masking.
 *
 * **Masking is a privacy feature and is applied here, not in the template.**
 * When a transaction has `display_description`, that text replaces the bank's
 * concept, and the merchant and the counterparty are neither shown nor
 * searchable.
 *
 * In a fragment architecture this is a real risk: any new template that drew
 * a raw row would skip it without anyone noticing. That is why everything
 * goes through `transactionView()` and **the type of the whole row is never
 * imported from `routes/`**.
 */

import {
  type AnyColumn,
  type SQL,
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  not,
  or,
  sql,
  sum,
} from "drizzle-orm";

import { maskIban } from "../lib/format.ts";
import { parseDescription, type OperationType, type ParsedDescription } from "./concept.ts";
import { coveredPart } from "./filters.ts";
import { merchantIsNamed, merchantLabel, merchantLabelOrNull } from "./merchant-label.ts";
import { FOLD, fold } from "./search-query.ts";
import { hasTag } from "./tags.ts";

import { db } from "../db/client.ts";
import {
  accounts,
  categories,
  merchants,
  recurringOccurrences,
  recurringSeries,
  transactions,
  type CategorySource,
  type TransactionStatus,
} from "../db/schema/index.ts";
import { NotFoundError } from "../lib/http.ts";
import { money, toMoneyString, type MoneyString } from "../lib/money.ts";

/**
 * A transaction as it can be shown.
 *
 * There is no `raw`, no `dedupKey`, no `entryReference`, and no bank concept
 * when it is masked. It is the only type the templates accept.
 */
export interface TransactionView {
  id: number;
  accountId: number;
  accountName: string | null;
  /**
   * What tells this account from the others of the espai. Null when it is the
   * only one, because then it says nothing.
   */
  accountLabel: string | null;
  bookingDate: string;
  valueDate: string | null;
  /**
   * Date used in reports. Equals `bookingDate` when there is no shift.
   * Differs for late salary (and any manual override).
   */
  reportingDate: string;
  /** A person locked the reporting date; the late-salary rule will not touch it. */
  reportingDateManual: boolean;
  amount: MoneyString;
  currency: string;
  status: TransactionStatus;
  /** The name of the movement in every list: the merchant, or its concept. */
  title: string;
  /**
   * The text that can be shown: the alias if there is one; otherwise the
   * bank's concept already parsed (without card or commission).
   */
  description: string;
  /**
   * Bank text without PAN/card/commission, for the button's `title`.
   * Null when there is an alias (the bank's data is not shown).
   */
  descriptionHint: string | null;
  /** Last 4 digits of the card, or null. Never with an alias. */
  last4: string | null;
  /**
   * Operation type deduced from the concept. Null when there is an alias (we
   * do not show the bank's metadata).
   */
  operationType: OperationType | null;
  counterparty: string;
  merchantId: number | null;
  merchantName: string | null;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: string | null;
  categorySource: CategorySource;
  categoryConfidence: number | null;
  needsReview: boolean;
  transferGroupId: string | null;
  notes: string;
  tags: string[];
  isExcluded: boolean;
  /** Of an expense, how much of it linked income pays for. */
  covered: MoneyString;
  /** True if someone has hidden the bank's concept. */
  isMasked: boolean;
  /** Recurring series linked via `recurring_occurrences`, if any. */
  seriesId: number | null;
  seriesLabel: string | null;
  /** The account's IBAN, already masked. */
  ibanMasked: string;
}

/**
 * How many other accounts the espai has, optionally only the ones with this
 * same name. Two rows with one IBAN are one account that a renewed consent
 * left twice, so they do not count as another.
 */
const otherAccounts = (sameName: boolean) => sql<number>`(
  select count(*)::int from accounts other
  where other.ledger_id = ${accounts.ledgerId}
    and other.id <> ${accounts.id}
    and (other.iban <> ${accounts.iban} or other.iban = '')
    ${sameName ? sql`and lower(trim(other.name)) = lower(trim(${accounts.name}))` : sql``}
)`;

/**
 * Explicit columns. Never a bare `select()` over `transactions`: the whole
 * row carries `raw`, which is the bank's response with names and IBAN.
 */
const Fields = {
  id: transactions.id,
  accountId: transactions.accountId,
  accountName: accounts.name,
  accountIban: accounts.iban,
  accountsBeside: otherAccounts(false),
  accountNamesakes: otherAccounts(true),
  bookingDate: transactions.bookingDate,
  valueDate: transactions.valueDate,
  reportingDate: transactions.reportingDate,
  reportingDateManual: transactions.reportingDateManual,
  amount: transactions.amount,
  currency: transactions.currency,
  status: transactions.status,
  description: transactions.description,
  displayDescription: transactions.displayDescription,
  normalizedDescription: transactions.normalizedDescription,
  counterparty: transactions.counterparty,
  merchantId: transactions.merchantId,
  merchantName: merchantLabelOrNull,
  merchantIsNamed,
  merchantIsTrimmed: sql<boolean | null>`${merchantLabel} <> ${merchants.displayName}`,
  categoryId: transactions.categoryId,
  categoryName: categories.name,
  categoryColor: categories.color,
  categorySource: transactions.categorySource,
  categoryConfidence: transactions.categoryConfidence,
  needsReview: transactions.needsReview,
  transferGroupId: transactions.transferGroupId,
  notes: transactions.notes,
  tags: transactions.tags,
  isExcluded: transactions.isExcluded,
  covered: sql<string>`case when ${transactions.amount} < 0 then ${coveredPart} else 0 end`,
  seriesId: recurringSeries.id,
  seriesLabel: recurringSeries.label,
} as const;

/**
 * The row as it comes out of the query. Columns coming from a `left join`
 * can be null, so it is written by hand instead of being derived from
 * `CAMPS`: deriving it would hide exactly that nullability.
 */
interface RawRow {
  id: number;
  accountId: number;
  accountName: string | null;
  /** Unmasked: read here, masked by `transactionView()`, never passed on. */
  accountIban: string | null;
  /** The espai's other accounts, and how many of them share this one's name. */
  accountsBeside: number;
  accountNamesakes: number;
  bookingDate: string;
  valueDate: string | null;
  reportingDate: string | null;
  reportingDateManual: boolean;
  amount: string;
  currency: string;
  status: TransactionStatus;
  description: string;
  displayDescription: string | null;
  normalizedDescription: string;
  counterparty: string;
  merchantId: number | null;
  merchantName: string | null;
  /** A person wrote the merchant's name. */
  merchantIsNamed: boolean | null;
  /** The merchant's stored name still has the bank's words in front. */
  merchantIsTrimmed: boolean | null;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: string | null;
  categorySource: CategorySource;
  categoryConfidence: number | null;
  needsReview: boolean;
  transferGroupId: string | null;
  notes: string;
  tags: string[];
  isExcluded: boolean;
  covered: string;
  seriesId: number | null;
  seriesLabel: string | null;
}

/**
 * The account, only as far as it is needed to tell it from the others.
 *
 * Many banks give the holder's name as the account's name. Under a movement it
 * reads as who paid, and two accounts of one person come out the same.
 */
function accountLabel(
  row: Pick<RawRow, "accountName" | "accountIban" | "accountsBeside" | "accountNamesakes">,
): string | null {
  if (row.accountsBeside === 0) return null;
  const name = row.accountName?.trim() ?? "";
  const iban = (row.accountIban ?? "").replace(/\s/g, "");
  if ((name === "" || row.accountNamesakes > 0) && iban.length > 8) {
    return `Compte ·${iban.slice(-4)}`;
  }
  return name || null;
}

/**
 * The merchant's name, except where the concept says more. In a Bizum or a
 * transfer the merchant is only the other person, and a name that lost the
 * bank's words was cut short to make room for them. What a person wrote always
 * wins.
 */
function movementTitle(row: RawRow, parsed: ParsedDescription): string {
  if (row.merchantName === null) return parsed.title;
  if (row.merchantIsNamed) return row.merchantName;
  return parsed.saysMore || row.merchantIsTrimmed ? parsed.title : row.merchantName;
}

/**
 * Turns a row into what can be shown, applying the masking.
 *
 * **It is the only door.** If a transaction is masked, this is where the
 * bank's concept, the counterparty and the merchant disappear. If it is not,
 * the concept is parsed for display only (without touching the DB).
 */
export function transactionView(row: RawRow): TransactionView {
  const masked = row.displayDescription !== null && row.displayDescription !== "";

  const reportingDate = row.reportingDate ?? row.bookingDate;

  if (masked) {
    return {
      id: row.id,
      accountId: row.accountId,
      accountName: row.accountName,
      accountLabel: accountLabel(row),
      bookingDate: row.bookingDate,
      valueDate: row.valueDate,
      reportingDate,
      reportingDateManual: row.reportingDateManual,
      amount: row.amount,
      currency: row.currency,
      status: row.status,
      title: row.displayDescription ?? "",
      description: row.displayDescription ?? "",
      descriptionHint: null,
      last4: null,
      operationType: null,
      counterparty: "",
      merchantId: row.merchantId,
      merchantName: null,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      categoryColor: row.categoryColor,
      categorySource: row.categorySource,
      categoryConfidence: row.categoryConfidence,
      needsReview: row.needsReview,
      transferGroupId: row.transferGroupId,
      notes: row.notes,
      tags: row.tags,
      isExcluded: row.isExcluded,
      covered: toMoneyString(row.covered),
      isMasked: true,
      seriesId: row.seriesId,
      seriesLabel: row.seriesLabel,
      ibanMasked: maskIban(row.accountIban ?? ""),
    };
  }

  const parsed = parseDescription(row.description);
  const hint = parsed.cleanedOriginal !== parsed.title ? parsed.cleanedOriginal : null;

  return {
    id: row.id,
    accountId: row.accountId,
    accountName: row.accountName,
    accountLabel: accountLabel(row),
    bookingDate: row.bookingDate,
    valueDate: row.valueDate,
    reportingDate,
    reportingDateManual: row.reportingDateManual,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    title: movementTitle(row, parsed),
    description: parsed.title,
    descriptionHint: hint,
    last4: parsed.last4,
    operationType: parsed.type,
    counterparty: row.counterparty,
    merchantId: row.merchantId,
    merchantName: row.merchantName,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    categoryColor: row.categoryColor,
    categorySource: row.categorySource,
    categoryConfidence: row.categoryConfidence,
    needsReview: row.needsReview,
    transferGroupId: row.transferGroupId,
    notes: row.notes,
    tags: row.tags,
    isExcluded: row.isExcluded,
    covered: toMoneyString(row.covered),
    isMasked: false,
    seriesId: row.seriesId,
    seriesLabel: row.seriesLabel,
    ibanMasked: maskIban(row.accountIban ?? ""),
  };
}

export interface TransactionsFilters {
  accountId: number | null;
  dateFrom: string | null;
  dateTo: string | null;
  categoryIds: number[];
  merchantId: number | null;
  /** Bounds on the amount without its sign. */
  amountMin?: string | null;
  amountMax?: string | null;
  search: string;
  /** Tag filter (case-insensitive). Null = no filter. */
  tag: string | null;
  /** Operation type (OR). Empty = all. */
  operationType: OperationType[];
  /** Last 4 digits of the card (OR). Empty = all. */
  cards: string[];
  onlyReview: boolean;
  onlyUnclassified: boolean;
  includeTransfers: boolean;
  /** Only paired transfers and movements the bank calls a transfer. */
  onlyTransfers?: boolean;
  /** Only money in or only money out. */
  direction?: "ingressos" | "despeses" | null;
  /** Only movements linked to a recurrent the person has confirmed. */
  onlyRecurring?: boolean;
  limit: number;
  offset: number;
}

/** SQL predicate aligned with `detectOperationType` (over the raw concept). */
function typePredicate(type: OperationType): SQL {
  const description = transactions.description;
  switch (type) {
    case "targeta":
      return sql`(
        ${description} ~* '^(COMPRA|PAGO[[:space:]]+(MOVIL|CON[[:space:]]+MOVIL|TARJETA|EN)[[:space:]])'
        OR ${description} ~* '\\yTARJ'
      )`;
    case "transferencia":
      return sql`(
        ${description} ILIKE 'TRANSFERENCIA%'
        OR ${description} ILIKE 'TRANSF %'
        OR ${description} ILIKE 'TRANSF.%'
      )`;
    case "bizum":
      return sql`(
        ${description} ILIKE 'BIZUM%'
        OR ${description} ILIKE 'ENVIO BIZUM%'
      )`;
    case "rebut":
      return sql`(
        ${description} ILIKE 'RECIBO%'
        OR ${description} ILIKE 'ADEUDO%'
      )`;
    case "altres": {
      // `or()` is typed as optional because it accepts zero arguments; here it
      // gets four fixed ones, so it cannot be undefined. It is checked instead
      // of being asserted with a `!`.
      const some = or(
        typePredicate("targeta"),
        typePredicate("transferencia"),
        typePredicate("bizum"),
        typePredicate("rebut"),
      );
      if (some === undefined) throw new Error("predicatTipus: cap predicat");
      return not(some);
    }
  }
}

function typeClause(type: OperationType[]): SQL | undefined {
  if (type.length === 0) return undefined;
  // If every type is selected, there is nothing to filter.
  if (type.length === 5) return undefined;
  return or(...type.map(typePredicate));
}

/** The concept contains these 4 digits as a block (not glued to more digits). */
function cardPredicate(v: string): SQL {
  return sql`${transactions.description} ~ ('(^|[^0-9])' || ${v} || '($|[^0-9])')`;
}

function cardClause(cards: string[]): SQL | undefined {
  if (cards.length === 0) return undefined;
  return and(typePredicate("targeta"), or(...cards.map(cardPredicate)));
}

/**
 * Last 4 digits of every card used in an account (or in the whole ledger if
 * none is given). It is deduced from the concept, just like `darrers4` in
 * `transactionView()`: there is no column in the DB.
 */
export async function cardsAvailable(
  ledgerId: number,
  accountId: number | null,
): Promise<string[]> {
  const on = and(
    eq(transactions.ledgerId, ledgerId),
    accountId !== null ? eq(transactions.accountId, accountId) : undefined,
    typePredicate("targeta"),
    // A masked transaction cannot be searched by the bank's concept
    // (transactionView): it must not reveal the card there either.
    or(isNull(transactions.displayDescription), eq(transactions.displayDescription, "")),
  );
  const rows = await db
    .selectDistinct({ description: transactions.description })
    .from(transactions)
    .where(on);

  const found = new Set<string>();
  for (const f of rows) {
    const { last4 } = parseDescription(f.description);
    if (last4) found.add(last4);
  }
  return [...found].toSorted();
}

/** Accents and capitals do not matter, on either side. */
function contains(column: AnyColumn, pattern: string): SQL {
  return sql`translate(lower(${column}), ${FOLD.from}, ${FOLD.to}) like ${pattern}`;
}

/**
 * Search over the **visible** text.
 *
 * A masked transaction cannot be found by the bank's concept or by the
 * counterparty: only by the alias a person has set and by the notes.
 * Otherwise what has been hidden could be guessed by trying words.
 */
export function searchClause(text: string): SQL | undefined {
  const pattern = `%${fold(text)}%`;
  // «BIZUM - Sopar» is what the screen says; the bank has a name in between.
  const bizum = /^bizum - (.+)$/.exec(fold(text).trim())?.[1];
  return or(
    and(
      isNotNull(transactions.displayDescription),
      or(
        contains(transactions.displayDescription, pattern),
        contains(transactions.notes, pattern),
      ),
    ),
    and(
      isNull(transactions.displayDescription),
      or(
        contains(transactions.description, pattern),
        bizum === undefined
          ? undefined
          : contains(transactions.description, `%bizum%concepto%${bizum}%`),
        contains(transactions.normalizedDescription, pattern),
        contains(transactions.counterparty, pattern),
        // The name a person gave it, which the bank's text does not have.
        inArray(
          transactions.merchantId,
          db
            .select({ id: merchants.id })
            .from(merchants)
            .where(contains(merchants.displayName, pattern)),
        ),
        contains(transactions.notes, pattern),
      ),
    ),
  );
}

function unmasked(): SQL | undefined {
  return or(isNull(transactions.displayDescription), eq(transactions.displayDescription, ""));
}

/** The merchants the filter can offer: only those a visible movement already names. */
export async function merchantOptions(
  ledgerId: number,
): Promise<{ value: number; text: string }[]> {
  return db
    .selectDistinct({ value: merchants.id, text: merchantLabel })
    .from(merchants)
    .innerJoin(transactions, eq(transactions.merchantId, merchants.id))
    .where(and(eq(transactions.ledgerId, ledgerId), unmasked()))
    .orderBy(merchantLabel);
}

function conditions(ledgerId: number, f: TransactionsFilters): SQL | undefined {
  const parts: (SQL | undefined)[] = [eq(transactions.ledgerId, ledgerId)];

  if (f.accountId !== null) parts.push(eq(transactions.accountId, f.accountId));
  if (f.dateFrom) parts.push(gte(transactions.bookingDate, f.dateFrom));
  if (f.dateTo) parts.push(lte(transactions.bookingDate, f.dateTo));
  if (f.categoryIds.length > 0) {
    // A parent includes its children.
    parts.push(
      inArray(
        transactions.categoryId,
        db
          .select({ id: categories.id })
          .from(categories)
          .where(
            or(
              inArray(categories.id, f.categoryIds),
              inArray(categories.parentId, f.categoryIds),
            ),
          ),
      ),
    );
  }
  if (f.merchantId !== null) {
    // A masked movement hides its merchant, so filtering by one must not find it.
    parts.push(eq(transactions.merchantId, f.merchantId), unmasked());
  }
  if (f.amountMin) parts.push(sql`abs(${transactions.amount}) >= ${f.amountMin}::numeric`);
  if (f.amountMax) parts.push(sql`abs(${transactions.amount}) <= ${f.amountMax}::numeric`);
  if (f.search.trim()) parts.push(searchClause(f.search.trim()));
  if (f.tag) parts.push(hasTag(f.tag));
  parts.push(typeClause(f.operationType));
  if (f.onlyTransfers) {
    parts.push(or(isNotNull(transactions.transferGroupId), typePredicate("transferencia")));
  }
  parts.push(cardClause(f.cards));
  if (f.onlyReview) parts.push(eq(transactions.needsReview, true));
  if (f.direction === "ingressos") parts.push(sql`${transactions.amount} > 0`);
  if (f.direction === "despeses") parts.push(sql`${transactions.amount} < 0`);
  if (f.onlyRecurring) {
    parts.push(
      inArray(
        transactions.id,
        db
          .select({ id: recurringOccurrences.transactionId })
          .from(recurringOccurrences)
          .innerJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
          .where(
            and(eq(recurringSeries.ledgerId, ledgerId), eq(recurringSeries.status, "active")),
          ),
      ),
    );
  }
  if (f.onlyUnclassified) parts.push(isNull(transactions.categoryId));
  // Transfers between the owner's own accounts are neither income nor
  // expense. Moviments lists them, because the account's balance has them;
  // what explains an income or expense figure asks to leave them out.
  if (!f.includeTransfers) parts.push(isNull(transactions.transferGroupId));

  return and(...parts);
}

export interface TransactionsPage {
  items: TransactionView[];
  total: number;
  /** Sum of the transactions matching the filters, not just of the page. */
  totalAmount: MoneyString;
  /** For each day on this page, the sum of that whole day under the same filters. */
  dayTotals: Record<string, MoneyString>;
  /** The newest day before the period that the other filters still match. */
  earlier?: string | null;
  limit: number;
  offset: number;
}

/** The newest income and expenses up to a day, for Resum: without transfers. */
export async function latestTransactions(
  ledgerId: number,
  until: string,
  limit: number,
): Promise<TransactionView[]> {
  const { items } = await listTransactions(ledgerId, {
    accountId: null,
    dateFrom: null,
    dateTo: until,
    categoryIds: [],
    merchantId: null,
    search: "",
    tag: null,
    operationType: [],
    cards: [],
    onlyReview: false,
    onlyUnclassified: false,
    includeTransfers: false,
    limit,
    offset: 0,
  });
  return items;
}

export async function listTransactions(
  ledgerId: number,
  filters: TransactionsFilters,
): Promise<TransactionsPage> {
  const on = conditions(ledgerId, filters);

  const [summary] = await db
    .select({ n: count(), total: sum(transactions.amount) })
    .from(transactions)
    .where(on);

  const rows = await db
    .select(Fields)
    .from(transactions)
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(recurringOccurrences, eq(recurringOccurrences.transactionId, transactions.id))
    .leftJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
    .where(on)
    .orderBy(desc(transactions.bookingDate), desc(transactions.id))
    .limit(filters.limit)
    .offset(filters.offset);

  // Over the whole day, so a day cut by pagination keeps its real total.
  const days = [...new Set(rows.map((r) => r.bookingDate))];
  const perDay =
    days.length === 0
      ? []
      : await db
          .select({ day: transactions.bookingDate, total: sum(transactions.amount) })
          .from(transactions)
          .where(and(on, inArray(transactions.bookingDate, days)))
          .groupBy(transactions.bookingDate);

  let earlier: string | null = null;
  if (filters.dateFrom) {
    const [before] = await db
      .select({ day: max(transactions.bookingDate) })
      .from(transactions)
      .where(
        and(
          conditions(ledgerId, { ...filters, dateFrom: null }),
          lt(transactions.bookingDate, filters.dateFrom),
        ),
      );
    earlier = before?.day ?? null;
  }

  return {
    items: rows.map(transactionView),
    earlier,
    dayTotals: Object.fromEntries(perDay.map((r) => [r.day, r.total ?? "0.00"])),
    total: summary?.n ?? 0,
    totalAmount: summary?.total ?? "0.00",
    limit: filters.limit,
    offset: filters.offset,
  };
}

/** How many of these movements are in the workspace, and what they add up to. */
export async function selectionTotal(
  ledgerId: number,
  ids: number[],
): Promise<{ count: number; total: MoneyString }> {
  if (ids.length === 0) return { count: 0, total: "0.00" };
  const [row] = await db
    .select({ n: count(), total: sum(transactions.amount) })
    .from(transactions)
    .where(and(eq(transactions.ledgerId, ledgerId), inArray(transactions.id, ids)));
  return { count: row?.n ?? 0, total: row?.total ?? "0.00" };
}

/** The espais a person can open, as a transfer names them. */
export interface NamedEspai {
  id: number;
  name: string;
  color: string;
}

export interface TransferPair {
  /** The leg this workspace holds. The money that left, when it holds both. */
  own: TransactionView;
  out: TransactionView | null;
  /** Null, like `out`, when that leg sits where this person cannot look. */
  in: TransactionView | null;
  /** The other workspace, when the pair crosses two and this person can open it. */
  otherEspai: NamedEspai | null;
  /** Without a sign: what moved. */
  amount: MoneyString;
}

/**
 * The paired transfers of a workspace, one entry a pair, newest first.
 *
 * `visible` are the workspaces this person can open. A leg anywhere else is
 * left null: naming its account would tell them about a workspace they do not
 * know exists.
 */
async function transferPairs(
  ledgerId: number,
  visible: NamedEspai[],
  where: SQL | undefined,
): Promise<TransferPair[]> {
  const matching = await db
    .selectDistinct({ group: transactions.transferGroupId })
    .from(transactions)
    .where(and(where, isNotNull(transactions.transferGroupId)));
  const groups = matching.flatMap(({ group }) => (group === null ? [] : [group]));
  if (groups.length === 0) return [];

  const legs = and(
    inArray(transactions.transferGroupId, groups),
    inArray(transactions.ledgerId, [ledgerId, ...visible.map((espai) => espai.id)]),
  );
  const [views, owners] = await Promise.all([
    transactionViewsWhere(legs, "date", Number.MAX_SAFE_INTEGER),
    db
      .select({ id: transactions.id, ledgerId: transactions.ledgerId })
      .from(transactions)
      .where(legs),
  ]);
  const ledgerOf = new Map(owners.map((row) => [row.id, row.ledgerId]));

  return [...Map.groupBy(views, (leg) => leg.transferGroupId).values()].flatMap((pair) => {
    const out = pair.find((leg) => money(leg.amount).isNegative()) ?? null;
    const into = pair.find((leg) => money(leg.amount).isPositive()) ?? null;
    const own = [out, into].find((leg) => leg !== null && ledgerOf.get(leg.id) === ledgerId);
    if (!own) return [];
    const other = own === out ? into : out;
    const otherLedger = other === null ? ledgerId : ledgerOf.get(other.id);
    return [
      {
        own,
        out,
        in: into,
        otherEspai:
          otherLedger === ledgerId
            ? null
            : (visible.find((espai) => espai.id === otherLedger) ?? null),
        amount: toMoneyString(money(own.amount).abs()),
      },
    ];
  });
}

/** The pair a movement belongs to, or 404. */
export async function transferPairOf(
  id: number,
  ledgerId: number,
  visible: NamedEspai[],
): Promise<TransferPair> {
  const [pair] = await transferPairs(
    ledgerId,
    visible,
    and(eq(transactions.id, id), eq(transactions.ledgerId, ledgerId)),
  );
  if (!pair) throw new NotFoundError("Aquest traspàs no existeix");
  return pair;
}

export interface TransferList {
  pairs: TransferPair[];
  /** Transfers to and from accounts this installation does not hold. */
  sent: TransactionsPage;
  received: TransactionsPage;
}

export async function listTransfers(
  ledgerId: number,
  visible: NamedEspai[],
  filters: TransactionsFilters,
): Promise<TransferList> {
  const outside = { ...filters, onlyTransfers: true, includeTransfers: false };
  const [pairs, sent, received] = await Promise.all([
    transferPairs(
      ledgerId,
      visible,
      conditions(ledgerId, { ...filters, onlyTransfers: true, includeTransfers: true }),
    ),
    listTransactions(ledgerId, { ...outside, direction: "despeses" }),
    listTransactions(ledgerId, { ...outside, direction: "ingressos" }),
  ]);
  return { pairs, sent, received };
}

/**
 * The counts on the Tots and Transferències tabs: each is what its tab lists,
 * so each has its own start, and a pair with both legs here counts once.
 */
export async function tabCounts(
  ledgerId: number,
  dateFrom: string | null = null,
  transfersFrom: string | null = dateFrom,
): Promise<{ all: number; transfers: number }> {
  const base: TransactionsFilters = {
    accountId: null,
    dateFrom,
    dateTo: null,
    categoryIds: [],
    merchantId: null,
    search: "",
    tag: "",
    operationType: [],
    cards: [],
    onlyReview: false,
    onlyUnclassified: false,
    includeTransfers: true,
    limit: 0,
    offset: 0,
  };
  const howMany = async (filters: TransactionsFilters, what?: SQL) => {
    const [row] = await db
      .select({ n: what ? countDistinct(what) : count() })
      .from(transactions)
      .where(conditions(ledgerId, filters));
    return row?.n ?? 0;
  };
  const [all, transfers] = await Promise.all([
    howMany(base),
    howMany(
      { ...base, dateFrom: transfersFrom, onlyTransfers: true },
      sql`coalesce(${transactions.transferGroupId}, ${transactions.id}::text)`,
    ),
  ]);
  return { all, transfers };
}

/**
 * Transactions matching a condition the caller built, ready to show.
 *
 * The condition **must** already restrict to one workspace: this adds nothing.
 */
export async function transactionViewsWhere(
  where: SQL | undefined,
  orderBy: "date" | "amount",
  limit: number,
): Promise<TransactionView[]> {
  const rows = await db
    .select(Fields)
    .from(transactions)
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(recurringOccurrences, eq(recurringOccurrences.transactionId, transactions.id))
    .leftJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
    .where(where)
    .orderBy(
      ...(orderBy === "amount"
        ? [sql`abs(${transactions.amount}) desc`, desc(transactions.bookingDate)]
        : [desc(transactions.bookingDate), desc(transactions.id)]),
    )
    .limit(limit);
  return rows.map(transactionView);
}

/** What the workspace remembers for a movement's merchant. */
export interface MerchantRule {
  merchant: string;
  /** Null when nothing is remembered. */
  category: string | null;
  /** False for a guess nobody has accepted yet. */
  confirmed: boolean;
}

/**
 * The rule behind a movement, or null when it has no merchant to speak of. A
 * masked movement hides its merchant, so it has none here either.
 */
export async function merchantRule(id: number, ledgerId: number): Promise<MerchantRule | null> {
  const [row] = await db
    .select({
      merchant: merchants.displayName,
      category: categories.name,
      confirmed: merchants.isConfirmed,
    })
    .from(transactions)
    .innerJoin(merchants, eq(merchants.id, transactions.merchantId))
    .leftJoin(categories, eq(categories.id, merchants.defaultCategoryId))
    .where(and(eq(transactions.id, id), eq(transactions.ledgerId, ledgerId), unmasked()))
    .limit(1);
  return row ?? null;
}

/** A transaction of this workspace, ready to show, or 404. */
export async function transactionInWorkspace(
  id: number,
  ledgerId: number,
): Promise<TransactionView> {
  const [row] = await db
    .select(Fields)
    .from(transactions)
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(recurringOccurrences, eq(recurringOccurrences.transactionId, transactions.id))
    .leftJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
    .where(and(eq(transactions.id, id), eq(transactions.ledgerId, ledgerId)))
    .limit(1);

  if (!row) throw new NotFoundError("Aquest moviment no existeix");
  return transactionView(row);
}

/** The raw row, for the services only. It never reaches any template. */
export async function transactionRow(id: number, ledgerId: number) {
  const [row] = await db
    .select({
      id: transactions.id,
      ledgerId: transactions.ledgerId,
      merchantId: transactions.merchantId,
      categoryId: transactions.categoryId,
      categorySource: transactions.categorySource,
      bookingDate: transactions.bookingDate,
      normalizedDescription: transactions.normalizedDescription,
      counterparty: transactions.counterparty,
      transferGroupId: transactions.transferGroupId,
      displayDescription: transactions.displayDescription,
    })
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.ledgerId, ledgerId)))
    .limit(1);

  if (!row) throw new NotFoundError("Aquest moviment no existeix");
  return row;
}

// --- Review tray -------------------------------------------------------------

/** A pending moviment, masked, plus the comerç key the queue groups on. */
export interface PendingReviewRow extends TransactionView {
  normalizedName: string | null;
}

/**
 * Every moviment still waiting for a person.
 *
 * The whole queue, not a page: Per revisar is a decision list, and grouping
 * by comerç happens afterwards. Masking stays in `transactionView`.
 */
export async function pendingForReview(ledgerId: number): Promise<PendingReviewRow[]> {
  const rows = await db
    .select({ ...Fields, normalizedName: merchants.normalizedName })
    .from(transactions)
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(recurringOccurrences, eq(recurringOccurrences.transactionId, transactions.id))
    .leftJoin(recurringSeries, eq(recurringSeries.id, recurringOccurrences.seriesId))
    .where(and(eq(transactions.ledgerId, ledgerId), eq(transactions.needsReview, true)))
    .orderBy(desc(transactions.bookingDate), desc(transactions.id));

  return rows.map((row) => {
    const view = transactionView(row);
    return Object.assign(view, { normalizedName: view.isMasked ? null : row.normalizedName });
  });
}
