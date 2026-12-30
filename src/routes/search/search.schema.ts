/**
 * What Cerca asks for.
 */

import { z } from "zod/v4";

export const GROUPS = [
  "tot",
  "comercos",
  "moviments",
  "categories",
  "etiquetes",
  "llocs",
] as const;
export type Group = (typeof GROUPS)[number];

export const searchSchema = z.object({
  q: z.string().max(200).catch("").default(""),
  grup: z.enum(GROUPS).catch("tot").default("tot"),
  /** Every espai the person can open, instead of this one. */
  abast: z
    .string()
    .optional()
    .transform((value) => value === "tots"),
});

export type SearchQuery = z.infer<typeof searchSchema>;
