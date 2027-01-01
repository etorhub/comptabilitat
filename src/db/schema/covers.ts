/**
 * What pays for an unexpected expense: a person's link between an expense and
 * the income, or the transfer from another workspace, that covers it.
 *
 * Both movements keep the amount the bank gave them. The linked part leaves
 * income and spending when they are added up (`countedAmount`).
 */

import {
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  unique,
} from "drizzle-orm/pg-core";

import { money, timestamps } from "./columns.ts";
import { transactions } from "./transactions.ts";

export const expenseCovers = pgTable(
  "expense_covers",
  {
    id: serial().notNull(),
    expenseId: integer("expense_id").notNull(),
    incomeId: integer("income_id").notNull(),
    /** How much of the income goes to this expense. Positive. */
    amount: money().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "pk_expense_covers", columns: [t.id] }),
    foreignKey({
      name: "fk_expense_covers_expense_id_transactions",
      columns: [t.expenseId],
      foreignColumns: [transactions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_expense_covers_income_id_transactions",
      columns: [t.incomeId],
      foreignColumns: [transactions.id],
    }).onDelete("cascade"),
    unique("uq_expense_covers_expense_income").on(t.expenseId, t.incomeId),
    index("ix_expense_covers_income_id").on(t.incomeId),
  ],
);
