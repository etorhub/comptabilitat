/**
 * Schemas of the recurring series (schedules).
 *
 * The detector only proposes; from here they are confirmed, dismissed,
 * created by hand, or their frequency and amount edited. The forecast only looks at the
 * active ones with `include_in_forecast`.
 */

import { z } from "zod/v4";

import { amountModeSchema, cadenceSchema } from "../../db/schema/enums.ts";
import { parseFormAmount, type MoneyString } from "../../lib/money.ts";

/** `serie` is the series whose panel is open; it travels with every mutation. */
export const selectedSchema = z.object({
  serie: z.coerce.number().int().positive().optional().catch(undefined),
});

export const forecastSwitchSchema = z.object({
  inclou: z.enum(["0", "1"]),
});

export const settingsSchema = z.object({
  cadence: cadenceSchema,
  amount_mode: amountModeSchema,
});

function amountField(signed: boolean) {
  return z
    .string()
    .trim()
    .transform((raw, ctx): MoneyString => {
      const parsed = parseFormAmount(raw, { signed });
      if (parsed === null) {
        ctx.addIssue({ code: "custom", message: "L'import no es valid" });
        return z.NEVER;
      }
      return parsed;
    });
}

/** The movement the form was filled from, or nothing when it is written by hand. */
export const pickedSchema = z.object({
  moviment: z.coerce.number().int().positive().optional().catch(undefined),
});

/** Every charge of the merchant, or only those of a similar amount. */
export const followSchema = z.object({ segueix: z.enum(["tots", "import"]) });

export const pickSearchSchema = z.object({
  q: z.string().trim().max(200).catch(""),
});

export const createSeriesSchema = z.object({
  label: z.string().trim().min(1, "Cal un nom").max(200),
  category_id: z.coerce.number().int().positive("Cal una categoria"),
  cadence: cadenceSchema,
  /** Absolute value; the direction is given by `sentit`. */
  amount: amountField(false),
  sentit: z.enum(["out", "in"]),
  next_expected_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La data ha de ser AAAA-MM-DD"),
});

export type CreateSeriesInput = z.infer<typeof createSeriesSchema>;

export const updateAmountSchema = z.object({
  amount: amountField(true),
});
