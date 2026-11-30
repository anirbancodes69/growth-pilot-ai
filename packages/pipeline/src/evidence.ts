// Evidence from replies (GP-2.20). A model proposes claims; this module decides
// what is stored. A claim is kept only when its quote stands, word for word, in
// what the sender wrote, and it is stored unverified.
import { isHiddenCharacter, type EventDraft } from '@growthpilot/agent-sdk';
import type {
  ConversationChannel,
  EvidenceClaimType,
  EvidenceDirectness,
  MessageDirection,
} from '@growthpilot/contracts';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import { NotFoundError, uuidv7, ValidationError } from '@growthpilot/shared';
import { and, desc, eq, lte, ne } from 'drizzle-orm';

import { splitLines, writtenBySender } from './opt-out.js';
import { lockPipeline } from './records.js';
import { suppressedEvent, suppressOptOut } from './suppression.js';

const { conversations, messages, contacts, evidenceClaims } = schema;

/** Characters as the database counts them: code points, not UTF-16 units. */
const codePoints = (text: string): string[] => Array.from(text);

/** Fewer visible characters than this prove nothing about what was said. */
const MIN_QUOTE_CHARACTERS = 3;
/** Earlier messages given as context, at most. */
const CONTEXT_MESSAGES = 10;

export interface QuoteSpan {
  /** Offsets in characters (code points) from the start of the body. */
  readonly start: number;
  readonly end: number;
  /** The body between them: what is stored as the quote. */
  readonly text: string;
}

/**
 * Where a quote stands in what the sender wrote, or null if it does not. The only
 * differences forgiven are characters the model was never shown (carriage returns,
 * invisible and direction-changing characters).
 */
export function locateQuote(body: string, quote: string): QuoteSpan | null {
  const wanted = codePoints(quote)
    .filter((character) => !isHiddenCharacter(character))
    .join('');
  if (codePoints(wanted.replace(/\s/g, '')).length < MIN_QUOTE_CHARACTERS) return null;

  const lines = splitLines(body);
  const own = writtenBySender(lines);
  const characters = codePoints(body);
  /** The visible characters, and for each its offset in the body. */
  let visible = '';
  const offsets: number[] = [];
  /** How many of the first n visible characters someone else wrote. */
  const othersBefore = [0];
  let offset = 0;
  lines.forEach((line, index) => {
    for (const character of line) {
      if (!isHiddenCharacter(character)) {
        visible += character;
        offsets.push(offset);
        othersBefore.push((othersBefore.at(-1) ?? 0) + (own[index] ? 0 : 1));
      }
      offset += 1;
    }
  });

  const length = codePoints(wanted).length;
  // Text quoted back to us may come before the same words in the sender's own.
  // Counted as the search advances, so that many occurrences stay cheap.
  let first = 0;
  let counted = 0;
  for (let at = visible.indexOf(wanted); at >= 0; at = visible.indexOf(wanted, at + 1)) {
    first += codePoints(visible.slice(counted, at)).length;
    counted = at;
    if (othersBefore[first + length] !== othersBefore[first]) continue;
    const start = offsets[first];
    const last = offsets[first + length - 1];
    if (start === undefined || last === undefined) return null;
    return { start, end: last + 1, text: characters.slice(start, last + 1).join('') };
  }
  return null;
}

export interface ThreadRequest {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly messageId: string;
}

export interface Thread {
  readonly channel: ConversationChannel;
  /** The reply to analyse. */
  readonly reply: ThreadMessage;
  /** What came before it, newest first. */
  readonly earlier: readonly ThreadMessage[];
}

interface ThreadMessage {
  readonly id: string;
  readonly direction: MessageDirection;
  readonly occurredAt: string;
  readonly subject: string | null;
  readonly body: string;
}

const toThreadMessage = (row: typeof messages.$inferSelect): ThreadMessage => ({
  id: row.id,
  direction: row.direction,
  occurredAt: row.occurredAt.toISOString(),
  subject: row.subject,
  body: row.body,
});

/** The inbound message of a conversation of this tenant, or a refusal. */
async function findReply(tx: TenantTransaction, conversationId: string, messageId: string) {
  const [reply] = await tx
    .select()
    .from(messages)
    .where(and(eq(messages.id, messageId), eq(messages.conversationId, conversationId)));
  if (!reply) throw new NotFoundError('Message not found in this conversation');
  if (reply.direction !== 'INBOUND') {
    throw new ValidationError('Only a message received from a contact can be analysed');
  }
  return reply;
}

export function readThread(
  database: Database,
  { tenantId, conversationId, messageId }: ThreadRequest,
): Promise<Thread> {
  return withTenant(database.db, tenantId, async (tx) => {
    const reply = await findReply(tx, conversationId, messageId);
    const earlier = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          ne(messages.id, messageId),
          lte(messages.occurredAt, reply.occurredAt),
        ),
      )
      .orderBy(desc(messages.occurredAt), desc(messages.id))
      .limit(CONTEXT_MESSAGES);
    return {
      channel: reply.channel,
      reply: toThreadMessage(reply),
      earlier: earlier.map(toThreadMessage),
    };
  });
}

/** A claim as a model proposes it: no identifiers and no verification. */
export interface ClaimDraft {
  readonly type: EvidenceClaimType;
  readonly quote: string;
  readonly directness: EvidenceDirectness;
  readonly confidencePercent: number;
  readonly explanation: string;
}

export interface Extraction {
  readonly tenantId: string;
  readonly executionId: string;
  readonly agentKey: string;
  /** From the task, never from the model. */
  readonly conversationId: string;
  readonly messageId: string;
  readonly claims: readonly ClaimDraft[];
}

/** Characters the database cannot hold, or would store altered. */
const storable = (text: string): string => text.replaceAll('\0', '').toWellFormed();

/**
 * Stores the verifiable claims of one reply inside the caller's transaction and
 * returns the events to announce. A stated opt-out the rules did not recognise
 * suppresses the sender here. Storing the same claim again adds nothing.
 */
export async function recordEvidence(
  tx: TenantTransaction,
  extraction: Extraction,
): Promise<EventDraft[]> {
  const { tenantId, executionId, agentKey, conversationId, messageId, claims } = extraction;
  await lockPipeline(tx, tenantId);
  const reply = await findReply(tx, conversationId, messageId);

  const added: string[] = [];
  let refused = 0;
  let optedOut = false;
  for (const claim of claims) {
    const span = locateQuote(reply.body, claim.quote);
    if (!span) {
      refused += 1;
      continue;
    }
    // Only what the sender said counts; a model's guess suppresses nobody.
    optedOut ||= claim.type === 'OPT_OUT' && claim.directness === 'STATED';
    const [row] = await tx
      .insert(evidenceClaims)
      .values({
        id: uuidv7(),
        tenantId,
        conversationId,
        messageId,
        type: claim.type,
        quote: span.text,
        quoteStart: span.start,
        quoteEnd: span.end,
        directness: claim.directness,
        confidencePercent: claim.confidencePercent,
        explanation: storable(claim.explanation),
        executionId,
      })
      .onConflictDoNothing()
      .returning({ id: evidenceClaims.id });
    if (row) added.push(row.id);
  }

  await recordAudit(tx, {
    tenantId,
    actorKind: 'agent',
    actorId: agentKey,
    action: 'evidence.extracted',
    targetRef: { type: 'message', id: messageId },
    // Counts only: what was said stays with the message.
    metadata: { added: added.length, refused },
  });

  const events: EventDraft[] = [
    {
      eventType: 'EVIDENCE_EXTRACTED',
      schemaVersion: 1,
      entityRefs: [
        { type: 'conversation', id: conversationId },
        { type: 'message', id: messageId },
        ...added.map((id) => ({ type: 'evidence_claim' as const, id })),
      ],
      payload: { conversationId, messageId, claimIds: added, refusedCount: refused },
    },
  ];
  if (optedOut) {
    const [row] = await tx
      .select({ id: contacts.id, email: contacts.email })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(eq(conversations.id, conversationId));
    if (!row) throw new NotFoundError('Contact not found');
    const suppressed = await suppressOptOut(tx, {
      tenantId,
      contact: row,
      messageId,
      recognisedBy: { kind: 'agent', id: agentKey },
    });
    if (suppressed) events.push(suppressedEvent(row.id, 'OPT_OUT', messageId));
  }
  return events;
}
