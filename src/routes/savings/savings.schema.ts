/**
 * Estalvi schemas. The keys are the wire format, in Catalan.
 */

import { z } from "zod/v4";

import { money, parseFormAmount, type MoneyString } from "../../lib/money.ts";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `mes` is the month being looked at. Anything else shows the open one. */
export const monthSchema = z.object({
  mes: z.string().regex(MONTH).optional().catch(undefined),
});

export const stampSchema = z.object({ mes: z.string().regex(MONTH, "El mes no és vàlid") });

/** Which suggestion is on show. */
export const suggestionSchema = z.object({
  proposta: z.coerce.number().int().min(0).max(1000).catch(0),
});

const positiveAmount = z
  .string("Escriu un import")
  .trim()
  .transform((raw, ctx): MoneyString => {
    const parsed = parseFormAmount(raw);
    if (parsed === null) {
      ctx.addIssue({ code: "custom", message: "Escriu un import com 1250 o 1250,50" });
      return z.NEVER;
    }
    if (!money(parsed).isPositive() || money(parsed).isZero()) {
      ctx.addIssue({ code: "custom", message: "Ha de ser més gran que zero" });
      return z.NEVER;
    }
    if (money(parsed).gte(1_000_000)) {
      ctx.addIssue({ code: "custom", message: "Ha de ser més petit que un milió" });
      return z.NEVER;
    }
    return parsed;
  });

export const goalSchema = z.object({ import: positiveAmount });

export const challengeSchema = z.object({
  categoria: z.coerce.number("Tria una categoria").int().positive("Tria una categoria"),
  limit: positiveAmount,
});
