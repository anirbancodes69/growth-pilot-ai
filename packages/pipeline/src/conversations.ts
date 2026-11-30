// Conversations and their messages (GP-2.18). Ingestion is repeatable: the same
// thread or message sent again returns what is stored and changes nothing.
import type {
  AddMessageRequest,
  AddMessageResponse,
  ConversationDetailResponse,
  ConversationResponse,
  CreateConversationRequest,
  ImportConversationResponse,
  ListConversationsQuery,
  MessageResponse,
  PageQuery,
} from '@growthpilot/contracts';
import { appendEvent } from '@growthpilot/control-plane';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import {
  ConflictError,
  NotFoundError,
  uuidv7,
  ValidationError,
  type Clock,
} from '@growthpilot/shared';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';

import { requireCampaign } from './campaigns.js';
import { detectOptOut } from './opt-out.js';
import { enrol } from './prospects.js';
import {
  decodeCursor,
  lockPipeline,
  paginate,
  TIMESTAMP,
  UUID,
  type PipelineActor,
} from './records.js';
import {
  OPT_OUT_ACTOR,
  suppressedContacts,
  suppressedEvent,
  suppressOptOut,
} from './suppression.js';

const { companies, contacts, leads, conversations, messages } = schema;

/** How far ahead a source's clock may be. */
export const CLOCK_SKEW_MS = 5 * 60_000;
/** Nothing earlier is a real message; far earlier cannot even be stored. */
const EARLIEST_MESSAGE_MS = Date.parse('1990-01-01T00:00:00Z');

type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

const toResponse = (row: ConversationRow): ConversationResponse => ({
  id: row.id,
  prospectId: row.leadId,
  contactId: row.contactId,
  campaignId: row.campaignId,
  channel: row.channel,
  externalId: row.externalThreadId,
  createdAt: row.createdAt.toISOString(),
});

const toMessage = (row: MessageRow): MessageResponse => ({
  id: row.id,
  conversationId: row.conversationId,
  direction: row.direction,
  externalId: row.externalId,
  subject: row.subject,
  body: row.body,
  occurredAt: row.occurredAt.toISOString(),
  optOutDetected: row.optOutRule !== null,
  createdAt: row.createdAt.toISOString(),
});

async function find(tx: TenantTransaction, conversationId: string): Promise<ConversationRow> {
  const [row] = await tx.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!row) throw new NotFoundError('Conversation not found');
  return row;
}

export function importConversation(
  database: Database,
  tenantId: string,
  request: CreateConversationRequest,
  actor: PipelineActor,
): Promise<ImportConversationResponse> {
  const { prospectId, contactId, campaignId = null, channel, externalId } = request;
  return withTenant(database.db, tenantId, async (tx) => {
    await lockPipeline(tx, tenantId);
    const [existing] = await tx
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.channel, channel), eq(conversations.externalThreadId, externalId)),
      );
    if (existing) {
      const same =
        existing.leadId === prospectId &&
        existing.contactId === contactId &&
        existing.campaignId === campaignId;
      if (!same) {
        throw new ConflictError('This thread is already stored with different participants');
      }
      return { ...toResponse(existing), created: false };
    }

    const [lead] = await tx.select().from(leads).where(eq(leads.id, prospectId));
    if (!lead) throw new NotFoundError('Prospect not found');
    const [contact] = await tx.select().from(contacts).where(eq(contacts.id, contactId));
    if (!contact) throw new NotFoundError('Contact not found');
    if (contact.companyId !== lead.companyId) {
      throw new ValidationError('Request validation failed', {
        details: {
          errors: [{ path: 'contactId', message: 'Belongs to another company than the prospect' }],
        },
      });
    }
    if (campaignId !== null) {
      await requireCampaign(tx, campaignId);
      await enrol(tx, tenantId, campaignId, lead.id);
    }
    const id = uuidv7();
    await tx.insert(conversations).values({
      id,
      tenantId,
      leadId: lead.id,
      companyId: lead.companyId,
      contactId,
      campaignId,
      channel,
      externalThreadId: externalId,
    });
    await recordAudit(tx, {
      tenantId,
      actorKind: 'user',
      actorId: actor.userId,
      action: 'conversation.imported',
      targetRef: { type: 'conversation', id },
      ip: actor.ip ?? null,
    });
    return { ...toResponse(await find(tx, id)), created: true };
  });
}

const sameMessage = (
  stored: MessageRow,
  conversationId: string,
  sent: AddMessageRequest,
): boolean =>
  stored.conversationId === conversationId &&
  stored.direction === sent.direction &&
  stored.subject === (sent.subject ?? null) &&
  stored.body === sent.body &&
  stored.occurredAt.getTime() === new Date(sent.occurredAt).getTime();

/**
 * Stores a message once. An inbound message is checked for an opt-out and
 * announced in the same transaction, so a refusal takes effect the moment the
 * message exists.
 */
export function addMessage(
  database: Database,
  tenantId: string,
  conversationId: string,
  request: AddMessageRequest,
  actor: PipelineActor,
  clock: Clock,
): Promise<AddMessageResponse> {
  const occurredAt = new Date(request.occurredAt);
  const invalidTime =
    occurredAt.getTime() > clock() + CLOCK_SKEW_MS
      ? 'Must not be in the future'
      : occurredAt.getTime() < EARLIEST_MESSAGE_MS
        ? 'Must not be before 1990'
        : undefined;
  if (invalidTime) {
    throw new ValidationError('Request validation failed', {
      details: { errors: [{ path: 'occurredAt', message: invalidTime }] },
    });
  }
  return withTenant(database.db, tenantId, async (tx) => {
    await lockPipeline(tx, tenantId);
    const conversation = await find(tx, conversationId);
    const [existing] = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.channel, conversation.channel),
          eq(messages.externalId, request.externalId),
        ),
      );
    if (existing) {
      if (!sameMessage(existing, conversationId, request)) {
        throw new ConflictError('A different message is already stored under this identifier');
      }
      return { ...toMessage(existing), created: false };
    }

    const inbound = request.direction === 'INBOUND';
    const optOutRule = inbound ? detectOptOut(request) : null;
    const id = uuidv7();
    const [row] = await tx
      .insert(messages)
      .values({
        id,
        tenantId,
        conversationId,
        channel: conversation.channel,
        direction: request.direction,
        externalId: request.externalId,
        subject: request.subject ?? null,
        body: request.body,
        occurredAt,
        optOutRule,
      })
      .returning();
    if (!row) throw new NotFoundError('Message not found');
    if (inbound) {
      if (optOutRule !== null) {
        const [contact] = await tx
          .select()
          .from(contacts)
          .where(eq(contacts.id, conversation.contactId));
        if (!contact) throw new NotFoundError('Contact not found');
        const added = await suppressOptOut(tx, {
          tenantId,
          contact,
          messageId: id,
          recognisedBy: { kind: 'system', id: OPT_OUT_ACTOR },
        });
        if (added) {
          await appendEvent(tx, {
            tenantId,
            producer: { source: { kind: 'system' }, emits: ['CONTACT_SUPPRESSED'] },
            draft: suppressedEvent(contact.id, 'OPT_OUT', id),
            correlationId: id,
            causationId: null,
          });
        }
      }
      await appendEvent(tx, {
        tenantId,
        producer: { source: { kind: 'user', userId: actor.userId }, emits: ['REPLY_RECEIVED'] },
        draft: {
          eventType: 'REPLY_RECEIVED',
          schemaVersion: 1,
          entityRefs: [
            { type: 'conversation', id: conversationId },
            { type: 'message', id },
            { type: 'contact', id: conversation.contactId },
          ],
          payload: { conversationId, messageId: id, contactId: conversation.contactId },
        },
        // Each inbound message begins its own chain of work.
        correlationId: id,
        causationId: null,
      });
    }
    await recordAudit(tx, {
      tenantId,
      actorKind: 'user',
      actorId: actor.userId,
      action: 'message.imported',
      targetRef: { type: 'message', id },
      metadata: { conversationId, direction: request.direction },
      ip: actor.ip ?? null,
    });
    return { ...toMessage(row), created: true };
  });
}

/** The names of each conversation's contact and company. */
async function named(
  tx: TenantTransaction,
  rows: readonly ConversationRow[],
): Promise<ConversationResponse[]> {
  if (rows.length === 0) return [];
  const names = await tx
    .select({
      contactId: contacts.id,
      contactName: contacts.fullName,
      companyName: companies.name,
    })
    .from(contacts)
    .innerJoin(companies, eq(companies.id, contacts.companyId))
    .where(
      inArray(
        contacts.id,
        rows.map((row) => row.contactId),
      ),
    );
  return rows.map((row) => {
    const found = names.find((candidate) => candidate.contactId === row.contactId);
    return {
      ...toResponse(row),
      ...(found ? { contactName: found.contactName, companyName: found.companyName } : {}),
    };
  });
}

export function getConversation(
  database: Database,
  tenantId: string,
  conversationId: string,
): Promise<ConversationDetailResponse> {
  return withTenant(database.db, tenantId, async (tx) => {
    const conversation = await find(tx, conversationId);
    const [row] = await tx
      .select({ contact: contacts, companyDomain: companies.domain })
      .from(contacts)
      .innerJoin(companies, eq(companies.id, contacts.companyId))
      .where(eq(contacts.id, conversation.contactId));
    if (!row) throw new NotFoundError('Contact not found');
    const { contact, companyDomain } = row;
    const suppressed = await suppressedContacts(tx, [
      { id: contact.id, email: contact.email, companyDomain },
    ]);
    const [described] = await named(tx, [conversation]);
    if (!described) throw new NotFoundError('Conversation not found');
    return {
      ...described,
      contact: {
        id: contact.id,
        fullName: contact.fullName,
        roleTitle: contact.roleTitle,
        email: contact.email,
        suppressed: suppressed.has(contact.id),
      },
    };
  });
}

/** Newest first. */
export function listConversations(
  database: Database,
  tenantId: string,
  { campaignId, prospectId, limit, cursor }: ListConversationsQuery,
): Promise<{ data: ConversationResponse[]; nextCursor: string | null }> {
  const [after] = cursor === undefined ? [] : decodeCursor(cursor, [UUID]);
  return withTenant(database.db, tenantId, async (tx) => {
    const rows = await tx
      .select()
      .from(conversations)
      .where(
        and(
          campaignId ? eq(conversations.campaignId, campaignId) : undefined,
          prospectId ? eq(conversations.leadId, prospectId) : undefined,
          after ? lt(conversations.id, after) : undefined,
        ),
      )
      .orderBy(desc(conversations.id))
      .limit(limit + 1);
    const { page, nextCursor } = paginate(rows, limit, (row) => [row.id]);
    return { data: await named(tx, page), nextCursor };
  });
}

/** In the order the messages were sent, oldest first. */
export function listMessages(
  database: Database,
  tenantId: string,
  conversationId: string,
  { limit, cursor }: PageQuery,
): Promise<{ data: MessageResponse[]; nextCursor: string | null }> {
  const after = cursor === undefined ? undefined : decodeCursor(cursor, [TIMESTAMP, UUID]);
  return withTenant(database.db, tenantId, async (tx) => {
    await find(tx, conversationId);
    const rows = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          after
            ? sql`(${messages.occurredAt}, ${messages.id}) > (${after[0]}::timestamptz, ${after[1]}::uuid)`
            : undefined,
        ),
      )
      .orderBy(asc(messages.occurredAt), asc(messages.id))
      .limit(limit + 1);
    const { page, nextCursor } = paginate(rows, limit, (row) => [
      row.occurredAt.toISOString(),
      row.id,
    ]);
    return { data: page.map(toMessage), nextCursor };
  });
}
