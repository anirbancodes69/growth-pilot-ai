import { z } from 'zod';

import { microsSchema, timestampSchema } from '../common.js';
import { USAGE_GROUPINGS } from '../enums.js';

export const usageQuerySchema = z.strictObject({
  /** Inclusive. Defaults to 30 days before `to`. */
  from: timestampSchema.optional(),
  /** Exclusive. Defaults to now. */
  to: timestampSchema.optional(),
  groupBy: z.enum(USAGE_GROUPINGS).default('agent'),
});

const tokens = z.number().int().min(0);

const totals = {
  costMicros: microsSchema,
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  /** True when any of the cost rests on a price that is not verified. */
  estimated: z.boolean(),
};

export const usageResponseSchema = z.object({
  from: timestampSchema,
  to: timestampSchema,
  groupBy: z.enum(USAGE_GROUPINGS),
  data: z.array(
    z.object({
      /** The agent key, model, day or workflow run ID; "none" for tasks outside a run. */
      key: z.string(),
      ...totals,
    }),
  ),
  total: z.object(totals),
});

export type UsageQuery = z.output<typeof usageQuerySchema>;
export type UsageResponse = z.infer<typeof usageResponseSchema>;
