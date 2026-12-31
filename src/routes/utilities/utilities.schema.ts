/**
 * Subministraments schemas. The keys are the wire format, in Catalan.
 */

import { z } from "zod/v4";

import { UTILITY_UNITS } from "../../db/schema/index.ts";
import { money, parseFormAmount, type MoneyString } from "../../lib/money.ts";

/**
 * A consumption as typed: `331`, `12,5`, `1.204`. A point followed by exactly
 * three digits separates thousands, as it does on the bill.
 */
export function parseQuantity(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s/g, "");
  const plain = /^\d{1,3}(\.\d{3})+(,\d{1,3})?$/.test(cleaned)
    ? cleaned.replaceAll(".", "")
    : cleaned;
  if (!/^\d{1,8}([.,]\d{1,3})?$/.test(plain)) return null;
  return money(plain.replace(",", ".")).toFixed();
}

const quantity = z
  .string()
  .trim()
  .default("")
  .transform((raw, ctx): string | null => {
    if (raw === "") return null;
    const parsed = parseQuantity(raw);
    if (parsed === null) {
      ctx.addIssue({ code: "custom", message: "Escriu un consum com 331 o 12,5" });
      return z.NEVER;
    }
    return parsed;
  });

const energy = z
  .string()
  .trim()
  .default("")
  .transform((raw, ctx): MoneyString | null => {
    if (raw === "") return null;
    const parsed = parseFormAmount(raw);
    if (parsed === null || money(parsed).gte(1_000_000)) {
      ctx.addIssue({ code: "custom", message: "Escriu un import com 52,30" });
      return z.NEVER;
    }
    return parsed;
  });

/** `total` is what the bill cost: its energy cannot cost more. */
export const readingSchema = (total: MoneyString) =>
  z.object({
    consum: quantity,
    energia: energy.refine((value) => value === null || money(value).lte(money(total)), {
      message: "L'energia no pot costar més que la factura sencera",
    }),
    /** The person has seen the question and says that it is right. */
    confirmat: z.literal("1").optional().catch(undefined),
    despres: z.literal("seguent").optional().catch(undefined),
    vista: z.enum(["detall", "consums"]).catch("consums"),
  });

export const billsSchema = z.object({
  mostra: z.literal("sense").optional().catch(undefined),
});

export const oneOffSchema = z.object({
  puntual: z.enum(["si", "no"]).transform((value) => value === "si"),
  torna: z.enum(["inici", "detall"]).catch("detall"),
});

export const ALERT_PERCENTAGES = [15, 25, 40, 60] as const;

export const alertSchema = z.object({
  avis: z.coerce
    .number()
    .refine((value) => ALERT_PERCENTAGES.some((option) => option === value), {
      message: "Tria un dels percentatges",
    }),
});

export const followSchema = z.object({
  categoria: z.coerce.number("Tria una categoria").int().positive("Tria una categoria"),
  unitat: z
    .enum([...UTILITY_UNITS, ""], "Tria una unitat")
    .transform((value) => (value === "" ? null : value)),
});
