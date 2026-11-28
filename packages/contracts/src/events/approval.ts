import { z } from 'zod';

import { entityRefSchema, timestampSchema, uuidSchema } from '../common.js';
import { ACTION_CLASSES, APPROVAL_OUTCOMES } from '../enums.js';
import { defineEvent } from './envelope.js';

export const approvalRequestedV1 = defineEvent(
  'APPROVAL_REQUESTED',
  1,
  z.object({
    approvalId: uuidSchema,
    actionClass: z.enum(ACTION_CLASSES),
    subjectRef: entityRefSchema,
    expiresAt: timestampSchema,
  }),
);

export const approvalResolvedV1 = defineEvent(
  'APPROVAL_RESOLVED',
  1,
  z.object({
    approvalId: uuidSchema,
    decision: z.enum(APPROVAL_OUTCOMES),
    taskId: uuidSchema,
  }),
);
