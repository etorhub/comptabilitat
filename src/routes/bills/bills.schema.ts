/**
 * Schemas of the bills resource. The month lives in the URL, so it can be
 * linked to and the back button works.
 */

import { z } from "zod/v4";

export const billsQuerySchema = z.object({
  mes: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional()
    .catch(undefined),
});
