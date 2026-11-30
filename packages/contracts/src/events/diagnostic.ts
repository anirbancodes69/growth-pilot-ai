import { z } from 'zod';

import { uuidSchema } from '../common.js';
import { defineEvent } from './envelope.js';

/** Published by the diagnostic agent so that event routing can be checked end to end. */
export const diagnosticCompletedV1 = defineEvent(
  'DIAGNOSTIC_COMPLETED',
  1,
  z.object({
    taskId: uuidSchema,
    message: z.string().max(200),
    /** How many further diagnostic tasks the chain should still create. */
    followUps: z.number().int().min(0).max(3),
  }),
);
