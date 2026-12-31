/**
 * The merchant's name as it is shown.
 *
 * `normalizeDescription` leaves some of the bank's words in front of the name
 * («Transaccion Contactless en Condis»). It cannot be fixed there: its key is
 * the merchant memory, and another key would split every merchant that already
 * exists. So the words come off when the name is read.
 */

import { sql } from "drizzle-orm";

import { merchants } from "../db/schema/index.ts";

/** What the normalization leaves in front. The names it writes have no accents. */
const BANK_WORDS =
  "^(transaccion( contactless)? en|internet en|inmediata (a favor de|recibida de|emitida a|de|a)) +";

const withoutBankWords = sql`regexp_replace(${merchants.displayName}, ${sql.raw(`'${BANK_WORDS}'`)}, '', 'i')`;

/**
 * True when a person wrote the name. The one the import writes is the key with
 * another capitalization, and nothing else.
 */
export const merchantIsNamed = sql<
  boolean | null
>`upper(${merchants.displayName}) <> ${merchants.normalizedName}`;

/** Use it instead of `merchants.displayName` in every query that feeds a screen. */
export const merchantLabel = sql<string>`case
  when ${merchantIsNamed} or ${withoutBankWords} = ${merchants.displayName} then ${merchants.displayName}
  else upper(left(${withoutBankWords}, 1)) || substr(${withoutBankWords}, 2)
end`;

/** The same, where the merchant comes from a `left join` and can be missing. */
export const merchantLabelOrNull = sql<string | null>`${merchantLabel}`;
