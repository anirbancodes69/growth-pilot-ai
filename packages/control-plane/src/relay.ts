// Publishes recorded events to the event queue. Delivery is at least once: an
// interruption between publishing and marking publishes the event again.
import { schema, withTenant, type Database } from '@growthpilot/db';
import type { Logger } from '@growthpilot/shared';
import { and, asc, inArray, isNull, sql } from 'drizzle-orm';

import type { EventQueue } from './event-queue.js';
import { withSpan } from './tracing.js';

const { events } = schema;

export interface RelayDependencies {
  /** The system role: finds which tenants have work (ADR-0020). */
  readonly discovery: Database;
  /** The worker role: reads and marks one tenant's events at a time. */
  readonly database: Database;
  readonly queue: EventQueue;
  readonly logger: Logger;
  readonly batchSize?: number;
}

const TENANTS_PER_PASS = 100;

/** Publishes one batch per tenant with unpublished events. Returns how many. */
export async function relayEvents(dependencies: RelayDependencies): Promise<number> {
  const { discovery, database, queue, logger, batchSize = 100 } = dependencies;
  const tenants = await discovery.db
    .select({ tenantId: events.tenantId })
    .from(events)
    .where(isNull(events.publishedAt))
    .groupBy(events.tenantId)
    // Longest waiting first, so that one busy tenant cannot starve the others.
    .orderBy(sql`min(${events.occurredAt})`)
    .limit(TENANTS_PER_PASS);

  let published = 0;
  for (const { tenantId } of tenants) {
    published += await withTenant(database.db, tenantId, async (tx) => {
      const batch = await tx
        .select({ id: events.id, traceContext: events.traceContext })
        .from(events)
        .where(isNull(events.publishedAt))
        .orderBy(asc(events.occurredAt), asc(events.id))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      const sent: string[] = [];
      for (const { id, traceContext } of batch) {
        try {
          await withSpan(
            'outbox.publish',
            { parent: traceContext, attributes: { 'growthpilot.event_id': id } },
            () => queue.publish({ tenantId, eventId: id }),
          );
        } catch (error) {
          // Keep what was sent; the rest is picked up by a later pass.
          logger.warn({ err: error, tenantId, eventId: id }, 'could not publish event');
          break;
        }
        sent.push(id);
      }
      if (sent.length > 0) {
        await tx
          .update(events)
          .set({ publishedAt: new Date() })
          .where(and(inArray(events.id, sent), isNull(events.publishedAt)));
      }
      return sent.length;
    });
  }
  return published;
}
