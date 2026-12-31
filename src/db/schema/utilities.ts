/**
 * Utilities: what a workspace follows, and what a person copied from each bill.
 *
 * A utility is a category, not a merchant, so changing company does not start
 * the history again. Electricity, gas and water are followed without a row
 * here once they have enough bills: a row records what somebody decided.
 *
 * The total of a bill is not stored. It is the amount of its movement.
 */

import {
  boolean,
  foreignKey,
  integer,
  numeric,
  pgTable,
  primaryKey,
  serial,
  unique,
  varchar,
} from "drizzle-orm/pg-core";

import { money, timestamps } from "./columns.ts";
import { ledgers } from "./ledgers.ts";
import { categories, transactions } from "./transactions.ts";

export const UTILITY_UNITS = ["kWh", "m³"] as const;
export type UtilityUnit = (typeof UTILITY_UNITS)[number];

export const utilities = pgTable(
  "utilities",
  {
    id: serial().notNull(),
    ledgerId: integer("ledger_id").notNull(),
    categoryId: integer("category_id").notNull(),
    /** Null: only the euros are followed. */
    unit: varchar({ length: 8 }).$type<UtilityUnit>(),
    /** How far over what was expected a bill has to be, in percent. */
    alertPct: integer("alert_pct").default(25).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "pk_utilities", columns: [t.id] }),
    foreignKey({
      name: "fk_utilities_ledger_id_ledgers",
      columns: [t.ledgerId],
      foreignColumns: [ledgers.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_utilities_category_id_categories",
      columns: [t.categoryId],
      foreignColumns: [categories.id],
    }).onDelete("cascade"),
    unique("uq_utilities_ledger_category").on(t.ledgerId, t.categoryId),
  ],
);

export const utilityBills = pgTable(
  "utility_bills",
  {
    id: serial().notNull(),
    transactionId: integer("transaction_id").notNull(),
    quantity: numeric({ precision: 12, scale: 3 }),
    /** What the energy cost, before standing charges and taxes. */
    energyAmount: money("energy_amount"),
    /** «És puntual»: it stays in the history and out of the forecast. */
    isOneOff: boolean("is_one_off").default(false).notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "pk_utility_bills", columns: [t.id] }),
    foreignKey({
      name: "fk_utility_bills_transaction_id_transactions",
      columns: [t.transactionId],
      foreignColumns: [transactions.id],
    }).onDelete("cascade"),
    unique("uq_utility_bills_transaction_id").on(t.transactionId),
  ],
);

export type Utility = typeof utilities.$inferSelect;
export type UtilityBill = typeof utilityBills.$inferSelect;
