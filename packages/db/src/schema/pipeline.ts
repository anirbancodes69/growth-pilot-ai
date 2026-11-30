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
} from '@growthpilot/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { citext, createdAt, id, oneOf, timestampColumn, updatedAt } from './columns.js';
import { agentExecutions } from './execution.js';
import { tenants, users } from './identity.js';

// The growth pipeline's records (docs/DATABASE_DESIGN.md §4.4), owned by
// @growthpilot/pipeline. Foreign keys carry tenant_id, and also keep a
// conversation's contact, company, prospect and campaign consistent.

const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' });

export const campaigns = pgTable(
  'campaigns',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    objective: text('objective'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('uq_campaigns_tenant_id').on(t.tenantId, t.id)],
);

export const companies = pgTable(
  'companies',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    /** Lower-case host name without `www.`; how companies are recognised again. */
    domain: citext('domain'),
    countryCode: text('country_code'),
    /** How the record got here, for example an import by a person. */
    source: jsonb('source').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_companies_tenant_id').on(t.tenantId, t.id),
    uniqueIndex('uq_companies_domain')
      .on(t.tenantId, t.domain)
      .where(sql`${t.domain} IS NOT NULL`),
    check('ck_companies_country', sql`${t.countryCode} ~ '^[A-Z]{2}$'`),
  ],
);

export const contacts = pgTable(
  'contacts',
  {
    id: id(),
    tenantId: tenantId(),
    companyId: uuid('company_id').notNull(),
    fullName: text('full_name').notNull(),
    roleTitle: text('role_title'),
    email: citext('email'),
    /** Where the personal data came from and when. */
    provenance: jsonb('provenance').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_contacts_tenant_id').on(t.tenantId, t.id),
    unique('uq_contacts_company_id').on(t.tenantId, t.companyId, t.id),
    uniqueIndex('uq_contacts_email')
      .on(t.tenantId, t.email)
      .where(sql`${t.email} IS NOT NULL`),
    foreignKey({
      name: 'fk_contacts_company',
      columns: [t.tenantId, t.companyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete('cascade'),
  ],
);

/** A company being pursued. A lead in stage `PROSPECT` is a prospect. */
export const leads = pgTable(
  'leads',
  {
    id: id(),
    tenantId: tenantId(),
    companyId: uuid('company_id').notNull(),
    stage: text('stage', { enum: LEAD_STAGES }).notNull().default('PROSPECT'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_leads_tenant_id').on(t.tenantId, t.id),
    unique('uq_leads_company').on(t.tenantId, t.companyId),
    unique('uq_leads_id_company').on(t.tenantId, t.id, t.companyId),
    foreignKey({
      name: 'fk_leads_company',
      columns: [t.tenantId, t.companyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete('cascade'),
    check('ck_leads_stage', oneOf(t.stage, LEAD_STAGES)),
  ],
);

export const campaignLeads = pgTable(
  'campaign_leads',
  {
    tenantId: tenantId(),
    campaignId: uuid('campaign_id').notNull(),
    leadId: uuid('lead_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_campaign_leads', columns: [t.tenantId, t.campaignId, t.leadId] }),
    foreignKey({
      name: 'fk_campaign_leads_campaign',
      columns: [t.tenantId, t.campaignId],
      foreignColumns: [campaigns.tenantId, campaigns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_campaign_leads_lead',
      columns: [t.tenantId, t.leadId],
      foreignColumns: [leads.tenantId, leads.id],
    }).onDelete('cascade'),
    index('ix_campaign_leads_lead').on(t.tenantId, t.leadId),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    tenantId: tenantId(),
    leadId: uuid('lead_id').notNull(),
    companyId: uuid('company_id').notNull(),
    contactId: uuid('contact_id').notNull(),
    campaignId: uuid('campaign_id'),
    channel: text('channel', { enum: CONVERSATION_CHANNELS }).notNull(),
    /** The thread's identifier where it came from; makes importing it repeatable. */
    externalThreadId: text('external_thread_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_conversations_tenant_id').on(t.tenantId, t.id),
    unique('uq_conversations_channel').on(t.tenantId, t.id, t.channel),
    unique('uq_conversations_thread').on(t.tenantId, t.channel, t.externalThreadId),
    foreignKey({
      name: 'fk_conversations_lead',
      columns: [t.tenantId, t.leadId, t.companyId],
      foreignColumns: [leads.tenantId, leads.id, leads.companyId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_conversations_contact',
      columns: [t.tenantId, t.companyId, t.contactId],
      foreignColumns: [contacts.tenantId, contacts.companyId, contacts.id],
    }).onDelete('cascade'),
    // Not checked when the conversation belongs to no campaign.
    foreignKey({
      name: 'fk_conversations_campaign_lead',
      columns: [t.tenantId, t.campaignId, t.leadId],
      foreignColumns: [campaignLeads.tenantId, campaignLeads.campaignId, campaignLeads.leadId],
    }),
    index('ix_conversations_lead').on(t.tenantId, t.leadId),
    index('ix_conversations_contact').on(t.tenantId, t.contactId),
    index('ix_conversations_campaign').on(t.tenantId, t.campaignId),
    check('ck_conversations_channel', oneOf(t.channel, CONVERSATION_CHANNELS)),
  ],
);

/** Source messages: written once, never changed (evidence quotes them). */
export const messages = pgTable(
  'messages',
  {
    id: id(),
    tenantId: tenantId(),
    conversationId: uuid('conversation_id').notNull(),
    channel: text('channel', { enum: CONVERSATION_CHANNELS }).notNull(),
    direction: text('direction', { enum: MESSAGE_DIRECTIONS }).notNull(),
    /** The message's identifier at its source; one message per channel and identifier. */
    externalId: text('external_id').notNull(),
    subject: text('subject'),
    body: text('body').notNull(),
    /** When it was sent or received, according to its source. */
    occurredAt: timestampColumn('occurred_at').notNull(),
    /** The rule that recognised an opt-out, decided when the message was stored. */
    optOutRule: text('opt_out_rule'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_messages_tenant_id').on(t.tenantId, t.id),
    unique('uq_messages_conversation').on(t.tenantId, t.conversationId, t.id),
    unique('uq_messages_external').on(t.tenantId, t.channel, t.externalId),
    foreignKey({
      name: 'fk_messages_conversation',
      columns: [t.tenantId, t.conversationId, t.channel],
      foreignColumns: [conversations.tenantId, conversations.id, conversations.channel],
    }).onDelete('cascade'),
    index('ix_messages_conversation_occurred').on(t.tenantId, t.conversationId, t.occurredAt),
    check('ck_messages_channel', oneOf(t.channel, CONVERSATION_CHANNELS)),
    check('ck_messages_direction', oneOf(t.direction, MESSAGE_DIRECTIONS)),
    check(
      'ck_messages_body',
      sql`char_length(${t.body}) BETWEEN 1 AND ${sql.raw(String(MAX_MESSAGE_LENGTH))}`,
    ),
    check('ck_messages_opt_out', sql`${t.optOutRule} IS NULL OR ${t.direction} = 'INBOUND'`),
  ],
);

/** Who must not be contacted. Entries are added, never changed or removed. */
export const suppressionList = pgTable(
  'suppression_list',
  {
    tenantId: tenantId(),
    kind: text('kind', { enum: SUPPRESSION_KINDS }).notNull(),
    /** An email address, a domain or a contact ID, according to `kind`. */
    value: citext('value').notNull(),
    reason: text('reason', { enum: SUPPRESSION_REASONS }).notNull(),
    sourceMessageId: uuid('source_message_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_suppression_list', columns: [t.tenantId, t.kind, t.value] }),
    index('ix_suppression_list_message').on(t.tenantId, t.sourceMessageId),
    foreignKey({
      name: 'fk_suppression_list_message',
      columns: [t.tenantId, t.sourceMessageId],
      foreignColumns: [messages.tenantId, messages.id],
    }),
    check('ck_suppression_list_kind', oneOf(t.kind, SUPPRESSION_KINDS)),
    check('ck_suppression_list_reason', oneOf(t.reason, SUPPRESSION_REASONS)),
  ],
);

/**
 * A typed statement quoting a message. The prospect and campaign are those of the
 * conversation. Offsets count characters (Unicode code points) from zero.
 */
export const evidenceClaims = pgTable(
  'evidence_claims',
  {
    id: id(),
    tenantId: tenantId(),
    conversationId: uuid('conversation_id').notNull(),
    messageId: uuid('message_id').notNull(),
    type: text('type', { enum: EVIDENCE_CLAIM_TYPES }).notNull(),
    quote: text('quote').notNull(),
    quoteStart: integer('quote_start').notNull(),
    quoteEnd: integer('quote_end').notNull(),
    directness: text('directness', { enum: EVIDENCE_DIRECTNESS }).notNull(),
    /** The model's own confidence; says nothing about verification. */
    confidencePercent: smallint('confidence_percent').notNull(),
    explanation: text('explanation').notNull(),
    verification: text('verification', { enum: EVIDENCE_VERIFICATIONS })
      .notNull()
      .default('UNVERIFIED'),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestampColumn('verified_at'),
    /** The execution that extracted it. */
    executionId: uuid('execution_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_evidence_claims_tenant_id').on(t.tenantId, t.id),
    // Extracting the same claim again adds nothing.
    unique('uq_evidence_claims_span').on(t.tenantId, t.messageId, t.type, t.quoteStart, t.quoteEnd),
    foreignKey({
      name: 'fk_evidence_claims_message',
      columns: [t.tenantId, t.conversationId, t.messageId],
      foreignColumns: [messages.tenantId, messages.conversationId, messages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_evidence_claims_execution',
      columns: [t.tenantId, t.executionId],
      foreignColumns: [agentExecutions.tenantId, agentExecutions.id],
    }),
    index('ix_evidence_claims_conversation').on(t.tenantId, t.conversationId),
    index('ix_evidence_claims_execution').on(t.tenantId, t.executionId),
    index('ix_evidence_claims_type').on(t.tenantId, t.type),
    check('ck_evidence_claims_type', oneOf(t.type, EVIDENCE_CLAIM_TYPES)),
    check('ck_evidence_claims_directness', oneOf(t.directness, EVIDENCE_DIRECTNESS)),
    check('ck_evidence_claims_verification', oneOf(t.verification, EVIDENCE_VERIFICATIONS)),
    check(
      'ck_evidence_claims_span',
      sql`${t.quoteStart} >= 0 AND ${t.quoteEnd} > ${t.quoteStart}
          AND char_length(${t.quote}) = ${t.quoteEnd} - ${t.quoteStart}`,
    ),
    check('ck_evidence_claims_confidence', sql`${t.confidencePercent} BETWEEN 0 AND 100`),
    check(
      'ck_evidence_claims_verified',
      sql`(${t.verification} = 'UNVERIFIED') = (${t.verifiedAt} IS NULL)`,
    ),
  ],
);
