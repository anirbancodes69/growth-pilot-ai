import { z } from 'zod';

import { timestampSchema, uuidSchema } from '../common.js';
import {
  CONVERSATION_CHANNELS,
  EVIDENCE_CLAIM_TYPES,
  EVIDENCE_DIRECTNESS,
  EVIDENCE_VERIFICATIONS,
  LEAD_STAGES,
  MAX_MESSAGE_LENGTH,
  MESSAGE_DIRECTIONS,
  SUPPRESSION_KINDS,
  SUPPRESSION_REASONS,
} from '../enums.js';

/** Request and response contracts for campaigns, prospects, conversations and suppressions. */

const text = (max: number) => z.string().trim().min(1).max(max);
/** An identifier given by the source, kept exactly as sent. */
const externalIdSchema = z.string().min(1).max(200);
const emailSchema = z.email().max(254);
/** A host name such as `example.com`; stored in lower case without `www.`. */
const domainSchema = z
  .string()
  .trim()
  .max(253)
  .regex(
    /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|[Xx][Nn]--[A-Za-z0-9-]{2,59})$/,
    'Enter a domain such as example.com',
  );

const pageLimit = z.coerce.number().int().min(1).max(200).default(50);
const cursor = z.string().min(1).max(500).optional();

export const pageQuerySchema = z.strictObject({ limit: pageLimit, cursor });

const page = <TItem extends z.ZodType>(item: TItem) =>
  z.object({ data: z.array(item), nextCursor: z.string().nullable() });

// Campaigns

export const createCampaignRequestSchema = z.strictObject({
  name: text(200),
  objective: text(2_000).optional(),
});

export const campaignResponseSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  objective: z.string().nullable(),
  createdAt: timestampSchema,
});

export const campaignListResponseSchema = page(campaignResponseSchema);

// Prospects

export const importProspectRequestSchema = z.strictObject({
  /** Enrols the prospect in this campaign. */
  campaignId: uuidSchema.optional(),
  company: z.strictObject({
    name: text(200),
    domain: domainSchema.optional(),
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
  }),
  contact: z.strictObject({
    fullName: text(200),
    roleTitle: text(200).optional(),
    email: emailSchema.optional(),
  }),
});

export const contactResponseSchema = z.object({
  id: uuidSchema,
  fullName: z.string(),
  roleTitle: z.string().nullable(),
  email: z.string().nullable(),
  /** True when this contact, their address or their domain must not be contacted. */
  suppressed: z.boolean(),
});

export const prospectResponseSchema = z.object({
  id: uuidSchema,
  stage: z.enum(LEAD_STAGES),
  company: z.object({
    id: uuidSchema,
    name: z.string(),
    domain: z.string().nullable(),
    countryCode: z.string().nullable(),
  }),
  contacts: z.array(contactResponseSchema),
  campaignIds: z.array(uuidSchema),
  createdAt: timestampSchema,
});

export const importProspectResponseSchema = prospectResponseSchema.extend({
  /** The imported contact. */
  contactId: uuidSchema,
  /** False when a contact with this email address already existed; it is unchanged. */
  created: z.boolean(),
});

export const listProspectsQuerySchema = z.strictObject({
  campaignId: uuidSchema.optional(),
  limit: pageLimit,
  cursor,
});

export const prospectListResponseSchema = page(prospectResponseSchema);

// Conversations

export const createConversationRequestSchema = z.strictObject({
  prospectId: uuidSchema,
  contactId: uuidSchema,
  campaignId: uuidSchema.optional(),
  channel: z.enum(CONVERSATION_CHANNELS),
  /** The thread's identifier at its source; repeating it creates nothing new. */
  externalId: externalIdSchema,
});

export const conversationResponseSchema = z.object({
  id: uuidSchema,
  prospectId: uuidSchema,
  contactId: uuidSchema,
  campaignId: uuidSchema.nullable(),
  channel: z.enum(CONVERSATION_CHANNELS),
  externalId: z.string(),
  createdAt: timestampSchema,
  /** Names for display; sent by the routes that read conversations. */
  contactName: z.string().optional(),
  companyName: z.string().optional(),
});

export const importConversationResponseSchema = conversationResponseSchema.extend({
  created: z.boolean(),
});

export const conversationDetailResponseSchema = conversationResponseSchema.extend({
  contact: contactResponseSchema,
});

export const listConversationsQuerySchema = z.strictObject({
  campaignId: uuidSchema.optional(),
  prospectId: uuidSchema.optional(),
  limit: pageLimit,
  cursor,
});

export const conversationListResponseSchema = page(conversationResponseSchema);

// Messages

export const addMessageRequestSchema = z.strictObject({
  /** The message's identifier at its source; one message per channel and identifier. */
  externalId: externalIdSchema,
  direction: z.enum(MESSAGE_DIRECTIONS),
  subject: z.string().max(300).optional(),
  /** Plain text, stored as sent. */
  body: z.string().min(1).max(MAX_MESSAGE_LENGTH),
  /** When it was sent or received. */
  occurredAt: timestampSchema,
});

export const messageResponseSchema = z.object({
  id: uuidSchema,
  conversationId: uuidSchema,
  direction: z.enum(MESSAGE_DIRECTIONS),
  externalId: z.string(),
  subject: z.string().nullable(),
  body: z.string(),
  occurredAt: timestampSchema,
  /** True when the message asked not to be contacted again. */
  optOutDetected: z.boolean(),
  createdAt: timestampSchema,
});

export const addMessageResponseSchema = messageResponseSchema.extend({
  /** False when the same message had been stored before; nothing happened again. */
  created: z.boolean(),
});

export const messageListResponseSchema = page(messageResponseSchema);

// Evidence claims

/** A typed quote from a message. `verification` is only ever set by a person. */
export const claimResponseSchema = z.object({
  id: uuidSchema,
  conversationId: uuidSchema,
  messageId: uuidSchema,
  type: z.enum(EVIDENCE_CLAIM_TYPES),
  quote: z.string(),
  /** Where the quote stands in the message body, counted in characters (code points). */
  quoteStart: z.number().int().min(0),
  quoteEnd: z.number().int().min(1),
  /** Whether the words say it, or the model concluded it. */
  directness: z.enum(EVIDENCE_DIRECTNESS),
  /** The model's own confidence. It says nothing about verification. */
  confidencePercent: z.number().int().min(0).max(100),
  /** Written by the model: show it as text. */
  explanation: z.string(),
  verification: z.enum(EVIDENCE_VERIFICATIONS),
  verifiedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
});

export const claimListResponseSchema = page(claimResponseSchema);

// Suppressions

export const createSuppressionRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('EMAIL'), value: emailSchema }),
  z.strictObject({ kind: z.literal('DOMAIN'), value: domainSchema }),
  z.strictObject({ kind: z.literal('CONTACT'), value: uuidSchema }),
]);

export const suppressionResponseSchema = z.object({
  kind: z.enum(SUPPRESSION_KINDS),
  value: z.string(),
  reason: z.enum(SUPPRESSION_REASONS),
  sourceMessageId: uuidSchema.nullable(),
  createdAt: timestampSchema,
});

export const createSuppressionResponseSchema = suppressionResponseSchema.extend({
  /** False when the entry already existed. */
  created: z.boolean(),
});

export const suppressionListResponseSchema = page(suppressionResponseSchema);

export type PageQuery = z.output<typeof pageQuerySchema>;
export type CreateCampaignRequest = z.output<typeof createCampaignRequestSchema>;
export type CampaignResponse = z.infer<typeof campaignResponseSchema>;
export type ImportProspectRequest = z.output<typeof importProspectRequestSchema>;
export type ContactResponse = z.infer<typeof contactResponseSchema>;
export type ProspectResponse = z.infer<typeof prospectResponseSchema>;
export type ImportProspectResponse = z.infer<typeof importProspectResponseSchema>;
export type ListProspectsQuery = z.output<typeof listProspectsQuerySchema>;
export type CreateConversationRequest = z.output<typeof createConversationRequestSchema>;
export type ConversationResponse = z.infer<typeof conversationResponseSchema>;
export type ImportConversationResponse = z.infer<typeof importConversationResponseSchema>;
export type ConversationDetailResponse = z.infer<typeof conversationDetailResponseSchema>;
export type ListConversationsQuery = z.output<typeof listConversationsQuerySchema>;
export type AddMessageRequest = z.output<typeof addMessageRequestSchema>;
export type MessageResponse = z.infer<typeof messageResponseSchema>;
export type ClaimResponse = z.infer<typeof claimResponseSchema>;
export type AddMessageResponse = z.infer<typeof addMessageResponseSchema>;
export type CreateSuppressionRequest = z.output<typeof createSuppressionRequestSchema>;
export type SuppressionResponse = z.infer<typeof suppressionResponseSchema>;
export type CreateSuppressionResponse = z.infer<typeof createSuppressionResponseSchema>;
