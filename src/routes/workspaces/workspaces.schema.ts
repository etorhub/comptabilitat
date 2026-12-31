/**
 * Workspace schemas.
 */

import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

import { ledgerKindSchema, ledgers } from "../../db/schema/index.ts";

const base = createInsertSchema(ledgers);

export const workspaceCreateSchema = base.pick({ name: true }).extend({
  /** Goes in the URL (`/e/<codi>`), so letters, numbers and hyphens only. */
  code: z
    .string()
    .trim()
    .min(1, "Cal un codi")
    .max(50, "El codi és massa llarg")
    .regex(/^[a-z0-9_-]+$/, "Només lletres minúscules, números, guions i guions baixos"),
  name: z.string().trim().min(1, "Cal un nom").max(120, "El nom és massa llarg"),
  description: z.string().trim().max(500).default(""),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/, "El color ha de ser un codi hexadecimal")
    .default("#2563eb"),
  kind: ledgerKindSchema.default("personal"),
});

const color = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/, "El color no és vàlid");

/**
 * Each setting saves on its own, so a request carries one key. None of them
 * may have a default: it would fill the absent keys and wipe what is stored.
 */
export const workspaceUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "Cal un nom").max(120, "El nom és massa llarg"),
    description: z.string().trim().max(500, "La descripció és massa llarga"),
    color,
    /**
     * Below this forecast balance the alert fires. If an account has a credit
     * line, the matching negative number goes here.
     */
    overdraft_threshold: z
      .string()
      .trim()
      .regex(/^-?\d+([.,]\d{1,2})?$/, "Ha de ser un import")
      .transform((v) => v.replace(",", ".")),
    kind: ledgerKindSchema,
    savings_enabled: z.enum(["0", "1"]).transform((v) => v === "1"),
  })
  .partial();

export type WorkspaceUpdate = z.infer<typeof workspaceUpdateSchema>;

/** One recipient of this espai's alerts. With none, the general ones are used. */
export const recipientSchema = z.object({
  correu: z
    .string()
    .trim()
    .max(255, "L'adreça és massa llarga")
    .pipe(z.email("Això no és una adreça de correu")),
});

export const colorPreviewSchema = z.object({ color });
