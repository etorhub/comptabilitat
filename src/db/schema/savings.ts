/**
 * Savings: the monthly goal of a workspace, its challenges and its stamps.
 *
 * Goals and challenges are kept by the month they start on and hold until a
 * later row replaces them, so changing one never rewrites a month that is
 * already closed. What a month saved is not stored: it comes out of the
 * movements. A stamp is the exception, because once given it is never taken
 * back, whatever happens to the movements afterwards.
 */

import {
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  serial,
  unique,
  varchar,
} from "drizzle-orm/pg-core";

import { money, timestamps } from "./columns.ts";
import { ledgers } from "./ledgers.ts";
import { categories } from "./transactions.ts";

export const savingsGoals = pgTable(
  "savings_goals",
  {
    id: serial().notNull(),
    ledgerId: integer("ledger_id").notNull(),
    /** `YYYY-MM`: the first month it holds for. */
    month: varchar({ length: 7 }).notNull(),
    amount: money().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "pk_savings_goals", columns: [t.id] }),
    foreignKey({
      name: "fk_savings_goals_ledger_id_ledgers",
      columns: [t.ledgerId],
      foreignColumns: [ledgers.id],
    }).onDelete("cascade"),
    unique("uq_savings_goals_ledger_month").on(t.ledgerId, t.month),
  ],
);

/** «Less than `limit` in this category», every month from `month` on. */
export const savingsChallenges = pgTable(
  "savings_challenges",
  {
    id: serial().notNull(),
    ledgerId: integer("ledger_id").notNull(),
    /** `YYYY-MM`: the first month it holds for. */
    month: varchar({ length: 7 }).notNull(),
    categoryId: integer("category_id").notNull(),
    /** Null: from this month on there is no challenge in the category. */
    limit: money("limit_amount"),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "pk_savings_challenges", columns: [t.id] }),
    foreignKey({
      name: "fk_savings_challenges_ledger_id_ledgers",
      columns: [t.ledgerId],
      foreignColumns: [ledgers.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_savings_challenges_category_id_categories",
      columns: [t.categoryId],
      foreignColumns: [categories.id],
    }).onDelete("cascade"),
    unique("uq_savings_challenges_ledger_month_category").on(t.ledgerId, t.month, t.categoryId),
  ],
);

/** A month that reached its goal, with the figures it had when it was stamped. */
export const savingsStamps = pgTable(
  "savings_stamps",
  {
    id: serial().notNull(),
    ledgerId: integer("ledger_id").notNull(),
    month: varchar({ length: 7 }).notNull(),
    goal: money().notNull(),
    saved: money().notNull(),
    challengesMet: integer("challenges_met").notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "pk_savings_stamps", columns: [t.id] }),
    foreignKey({
      name: "fk_savings_stamps_ledger_id_ledgers",
      columns: [t.ledgerId],
      foreignColumns: [ledgers.id],
    }).onDelete("cascade"),
    unique("uq_savings_stamps_ledger_month").on(t.ledgerId, t.month),
  ],
);

export type SavingsGoal = typeof savingsGoals.$inferSelect;
export type SavingsChallenge = typeof savingsChallenges.$inferSelect;
export type SavingsStamp = typeof savingsStamps.$inferSelect;
