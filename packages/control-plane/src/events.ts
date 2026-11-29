// The transactional outbox (ADR-0006, docs/EVENT_CONTRACTS.md): an event is
// recorded in the same transaction as the change it describes.
import type { EventDraft } from '@growthpilot/agent-sdk';
import { parseEvent, type DomainEvent } from '@growthpilot/contracts';
import { schema, type TenantTransaction } from '@growthpilot/db';
import { InternalError, uuidv7 } from '@growthpilot/shared';

import { currentTraceparent } from './tracing.js';

const { events } = schema;

export interface EventProducer {
  readonly source: DomainEvent['source'];
  /** The only event types this producer may append. */
  readonly emits: readonly string[];
}

export const APPROVAL_PRODUCER: EventProducer = {
  source: { kind: 'system' },
  emits: ['APPROVAL_REQUESTED', 'APPROVAL_RESOLVED'],
};

export interface AppendEvent {
  readonly tenantId: string;
  readonly producer: EventProducer;
  readonly draft: EventDraft;
  /** The workflow run, or the root task, shared by the whole chain. */
  readonly correlationId: string;
  /** The task or event that directly caused this one. */
  readonly causationId: string | null;
}

/** Validates and records one event; nothing is published until the relay runs. */
export async function appendEvent(tx: TenantTransaction, request: AppendEvent): Promise<string> {
  const { tenantId, producer, draft, correlationId, causationId } = request;
  if (!producer.emits.includes(draft.eventType)) {
    throw new InternalError(`This producer may not publish ${draft.eventType}`);
  }
  const event = parseEvent({
    eventId: uuidv7(),
    eventType: draft.eventType,
    schemaVersion: draft.schemaVersion,
    tenantId,
    occurredAt: new Date().toISOString(),
    source: producer.source,
    correlationId,
    causationId,
    entityRefs: draft.entityRefs,
    payload: draft.payload,
  });
  await tx.insert(events).values({
    id: event.eventId,
    tenantId,
    eventType: event.eventType,
    schemaVersion: event.schemaVersion,
    source: event.source,
    correlationId,
    causationId,
    entityRefs: event.entityRefs,
    payload: event.payload,
    occurredAt: new Date(event.occurredAt),
    traceContext: currentTraceparent(),
  });
  return event.eventId;
}
