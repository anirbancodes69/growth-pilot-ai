import { z } from 'zod';

import { agentKeySchema, microsSchema, uuidSchema } from '../common.js';
import { BUDGET_SCOPES } from '../enums.js';
import { defineEvent } from './envelope.js';

/** A budget reached a threshold. Published once per budget and period. */
export const budgetThresholdReachedV1 = defineEvent(
  'BUDGET_THRESHOLD_REACHED',
  1,
  z.object({
    scope: z.enum(BUDGET_SCOPES),
    thresholdPercent: z.union([z.literal(80), z.literal(100)]),
    limitMicros: microsSchema,
    spentMicros: microsSchema,
    /** Set for a workflow run budget. */
    workflowRunId: uuidSchema.nullable(),
    /** Set for an agent's daily budget. */
    agentKey: agentKeySchema.nullable(),
  }),
);
