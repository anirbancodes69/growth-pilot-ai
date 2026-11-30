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

/**
 * A reply was read for evidence. The claims are referenced, never copied; the
 * count shows how many a model offered that could not be verified.
 */
export const evidenceExtractedV1 = defineEvent(
  'EVIDENCE_EXTRACTED',
  1,
  z.object({
    conversationId: uuidSchema,
    messageId: uuidSchema,
    /** The claims this extraction added. */
    claimIds: z.array(uuidSchema),
    /** Claims refused because their quote is not in the sender's own words. */
    refusedCount: z.number().int().min(0),
  }),
);
