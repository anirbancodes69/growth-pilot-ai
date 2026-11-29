// Turns events into tasks through subscriptions (docs/ORCHESTRATION.md §4).
// Safe to run any number of times for one event: each subscription records that
// it consumed it, in the transaction that creates the task.
import type { Subscription } from '@growthpilot/agent-sdk';
import { parseEvent, type DomainEvent } from '@growthpilot/contracts';
import { schema, withTenant, type Database, type TenantTransaction } from '@growthpilot/db';
import { POLICY_VERSION } from '@growthpilot/policy';
import { AppError, uuidv7, type Logger } from '@growthpilot/shared';
import { and, eq, sql } from 'drizzle-orm';

import { MAX_EVENT_ATTEMPTS, type EventJob } from './event-queue.js';
import { errorRecord } from './execution.js';
import { assessFollowUp } from './task-guards.js';
import type { TaskService } from './task-service.js';
import { withSpan } from './tracing.js';

const { events, eventConsumptions, policyDecisions } = schema;

/**
 * Marks an event as fully routed, whether or not anything subscribes to it. The
 * scheduler re-publishes events that lack this mark.
 */
export const ROUTER_CONSUMER = 'router';

export interface RouterDependencies {
  readonly database: Database;
  readonly tasks: TaskService;
  readonly subscriptions: readonly Subscription[];
  readonly logger: Logger;
}

/** Assessments that are a policy refusal, and how each is recorded. */
const REFUSALS: Partial<Record<string, { reasonCode: string; policyId: string }>> = {
  loop: { reasonCode: 'LOOP_GUARD', policyId: 'deny.loop_guard' },
  target_disabled: {
    reasonCode: 'TARGET_AGENT_DISABLED',
    policyId: 'integrity.delegation_target',
  },
  budget_exhausted: { reasonCode: 'BUDGET_EXHAUSTED', policyId: 'deny.budget' },
};

type EventRow = typeof events.$inferSelect;

const toEnvelope = (row: EventRow): DomainEvent =>
  parseEvent({
    eventId: row.id,
    eventType: row.eventType,
    schemaVersion: row.schemaVersion,
    tenantId: row.tenantId,
    occurredAt: row.occurredAt.toISOString(),
    source: row.source,
    correlationId: row.correlationId,
    causationId: row.causationId,
    entityRefs: row.entityRefs,
    payload: row.payload,
  });

async function recordConsumption(
  tx: TenantTransaction,
  { tenantId, eventId }: EventJob,
  consumer: string,
  outcome: { status: 'PROCESSED' } | { status: 'FAILED'; error: string; terminal: boolean },
): Promise<number> {
  const failed = outcome.status === 'FAILED';
  const first = failed && outcome.terminal ? MAX_EVENT_ATTEMPTS : 1;
  const [row] = await tx
    .insert(eventConsumptions)
    .values({
      tenantId,
      eventId,
      consumer,
      status: outcome.status,
      attempts: first,
      lastError: failed ? outcome.error : null,
    })
    .onConflictDoUpdate({
      target: [eventConsumptions.tenantId, eventConsumptions.eventId, eventConsumptions.consumer],
      set: {
        status: outcome.status,
        attempts:
          failed && outcome.terminal
            ? sql`${MAX_EVENT_ATTEMPTS}`
            : sql`${eventConsumptions.attempts} + 1`,
        lastError: failed ? outcome.error : null,
        updatedAt: new Date(),
      },
    })
    .returning({ attempts: eventConsumptions.attempts });
  return row?.attempts ?? first;
}

/** Handles one subscription; returns the task to dispatch, if any. */
async function consume(
  dependencies: RouterDependencies,
  job: EventJob,
  event: DomainEvent,
  subscription: Subscription,
): Promise<string | undefined> {
  const { database, tasks } = dependencies;
  const { consumer, agentKey } = subscription;
  return withTenant(database.db, job.tenantId, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`consume:${job.tenantId}:${job.eventId}:${consumer}`}))`,
    );
    const [existing] = await tx
      .select()
      .from(eventConsumptions)
      .where(
        and(eq(eventConsumptions.eventId, job.eventId), eq(eventConsumptions.consumer, consumer)),
      );
    if (existing && (existing.status === 'PROCESSED' || existing.attempts >= MAX_EVENT_ATTEMPTS)) {
      return undefined;
    }

    const done = async (taskId?: string) => {
      await recordConsumption(tx, job, consumer, { status: 'PROCESSED' });
      return taskId;
    };
    const wanted = subscription.map(event.payload);
    // Only events caused by a task can create follow-ups of it.
    if (!wanted || event.source.kind !== 'agent' || !event.causationId) return done();

    const followUp = {
      parentTaskId: event.causationId,
      agentKey,
      entity: wanted.entity,
      input: wanted.input,
      dedupeKey: `${consumer}:${wanted.entity.id}:v${String(subscription.schemaVersion)}`,
    };
    const assessment = await assessFollowUp(tx, followUp);
    const refusal = assessment.kind in REFUSALS ? REFUSALS[assessment.kind] : undefined;
    if (refusal) {
      // A deliberate refusal, recorded where policy refusals are looked for.
      await tx.insert(policyDecisions).values({
        id: uuidv7(),
        tenantId: job.tenantId,
        subjectKind: 'system',
        subjectId: consumer,
        actionClass: 'INTERNAL_WRITE',
        resourceRef: { eventId: job.eventId, agentKey },
        decision: 'DENY',
        reasonCode: refusal.reasonCode,
        policyIds: [refusal.policyId],
        policyVersion: POLICY_VERSION,
        effectiveAutonomyLevel: 1,
      });
      return done();
    }
    if (assessment.kind === 'cancelled') return done();

    const { taskId } = await tasks.insertFollowUp(tx, job.tenantId, followUp, {
      kind: 'system',
      id: consumer,
    });
    return done(taskId);
  });
}

/** Failures worth another delivery. Anything unrecognised may be an outage. */
const isRetryable = (error: unknown) => !(error instanceof AppError) || error.retryable;

/**
 * Routes one event to every subscription. Throws when another delivery could
 * succeed where this one did not.
 */
export async function routeEvent(dependencies: RouterDependencies, job: EventJob): Promise<void> {
  const { database, logger } = dependencies;
  const [row] = await withTenant(database.db, job.tenantId, (tx) =>
    tx.select().from(events).where(eq(events.id, job.eventId)),
  );
  if (!row) {
    logger.warn({ ...job }, 'event not found');
    return;
  }

  const mark = (consumer: string, outcome: Parameters<typeof recordConsumption>[3]) =>
    withTenant(database.db, job.tenantId, (tx) => recordConsumption(tx, job, consumer, outcome));

  let event: DomainEvent;
  try {
    event = toEnvelope(row);
  } catch (error) {
    logger.error({ err: error, ...job }, 'event does not match any contract');
    await mark(ROUTER_CONSUMER, {
      status: 'FAILED',
      error: 'The event does not match its contract',
      terminal: true,
    });
    return;
  }

  await withSpan(
    'event.route',
    {
      parent: row.traceContext,
      attributes: {
        'growthpilot.tenant_id': job.tenantId,
        'growthpilot.event_id': job.eventId,
        'growthpilot.event_type': event.eventType,
      },
    },
    () => deliver(dependencies, job, event, mark),
  );
}

type Mark = (consumer: string, outcome: Parameters<typeof recordConsumption>[3]) => Promise<number>;

async function deliver(
  dependencies: RouterDependencies,
  job: EventJob,
  event: DomainEvent,
  mark: Mark,
): Promise<void> {
  const { tasks, subscriptions, logger } = dependencies;
  let retry: unknown;
  for (const subscription of subscriptions) {
    if (
      subscription.eventType !== event.eventType ||
      subscription.schemaVersion !== event.schemaVersion
    ) {
      continue;
    }
    try {
      const taskId = await consume(dependencies, job, event, subscription);
      if (taskId) await tasks.dispatch(job.tenantId, taskId);
    } catch (error) {
      logger.warn(
        { err: error, ...job, consumer: subscription.consumer },
        'event consumption failed',
      );
      const attempts = await mark(subscription.consumer, {
        status: 'FAILED',
        error: errorRecord(error).message,
        terminal: !isRetryable(error),
      });
      if (attempts < MAX_EVENT_ATTEMPTS) retry = error;
    }
  }
  if (retry !== undefined) {
    throw new Error('Event routing is incomplete and will be retried', { cause: retry });
  }
  await mark(ROUTER_CONSUMER, { status: 'PROCESSED' });
}
