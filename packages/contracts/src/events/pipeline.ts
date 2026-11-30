import { z } from 'zod';

import { uuidSchema } from '../common.js';
import { SUPPRESSION_REASONS } from '../enums.js';
import { defineEvent } from './envelope.js';

/**
 * An inbound message was stored. Published by conversation ingestion, whether a
 * person imported the message or an integration received it. References only:
 * consumers read the message under their tenant.
 */
export const replyReceivedV1 = defineEvent(
  'REPLY_RECEIVED',
  1,
  z.object({
    conversationId: uuidSchema,
    messageId: uuidSchema,
    contactId: uuidSchema.optional(),
  }),
);

/** A contact must no longer be contacted. Never carries the address itself. */
export const contactSuppressedV1 = defineEvent(
  'CONTACT_SUPPRESSED',
  1,
  z.object({
    contactId: uuidSchema,
    reason: z.enum(SUPPRESSION_REASONS),
    /** The message that asked for it; null when a person added the entry. */
    sourceMessageId: uuidSchema.nullable(),
  }),
);
