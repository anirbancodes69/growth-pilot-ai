// Work that no request triggers (docs/ORCHESTRATION.md §11). Each pass finds due
// work in any tenant with the system role, then acts on one tenant at a time with
// the worker role (ADR-0020). Every action re-checks under a lock, so running a
// pass twice, or from two processes, does no harm.
import { schema, withTenant, type Database } from '@growthpilot/db';
import type { Clock, Logger } from '@growthpilot/shared';
import { and, asc, eq, inArray, isNull, lte, notExists, or, sql } from 'drizzle-orm';

import { settleApproval } from './approvals.js';
import type { EventQueue } from './event-queue.js';
import { abandonExpired } from './execution.js';
import { ROUTER_CONSUMER } from './router.js';
import { refreshRunStatus } from './run-status.js';
import type { TaskService } from './task-service.js';

const { tasks, approvals, events, eventConsumptions } = schema;

const BATCH = 500;
/** Unrouted events older than this need a person, not another delivery. */
const REPUBLISH_WINDOW = sql`interval '7 days'`;

export interface Maintenance {
  readonly discovery: Database;
  readonly database: Database;
  readonly logger: Logger;
}

const ago = (ms: number) => sql`now() - ${ms} * interval '1 millisecond'`;

/** One failing item must not stop the others in a pass. */
async function each<T extends { tenantId: string }>(
  { logger }: Maintenance,
  items: readonly T[],
  act: (item: T) => Promise<boolean>,
): Promise<number> {
  let done = 0;
  for (const item of items) {
    try {
      if (await act(item)) done += 1;
    } catch (error) {
      logger.error({ err: error, item }, 'maintenance action failed');
    }
  }
  return done;
}

/**
 * Takes back tasks whose worker stopped renewing its lease. The queue normally
 * redelivers such a job first; this covers a job that no longer exists.
 */
export async function reapExpiredLeases(
  maintenance: Maintenance,
  tasksService: TaskService,
  { graceMs }: { graceMs: number },
): Promise<number> {
  const expired = await maintenance.discovery.db
    .select({ tenantId: tasks.tenantId, taskId: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.status, 'RUNNING'), lte(tasks.leaseExpiresAt, ago(graceMs))))
    .orderBy(asc(tasks.leaseExpiresAt))
    .limit(BATCH);
  return each(maintenance, expired, async ({ tenantId, taskId }) => {
    const outcome = await withTenant(maintenance.database.db, tenantId, async (tx) => {
      const [task] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.status, 'RUNNING'),
            lte(tasks.leaseExpiresAt, sql`now()`),
          ),
        )
        .for('update', { skipLocked: true });
      if (!task) return undefined;
      const abandoned = await abandonExpired(tx, task);
      if (abandoned === 'RESUMABLE') {
        await tx
          .update(tasks)
          .set({
            status: 'QUEUED',
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: new Date(),
          })
          .where(eq(tasks.id, taskId));
        await refreshRunStatus(tx, task.workflowRunId);
      }
      return abandoned;
    });
    if (outcome === undefined) return false;
    maintenance.logger.warn({ tenantId, taskId, outcome }, 'reclaimed an expired lease');
    if (outcome === 'RESUMABLE') await tasksService.dispatch(tenantId, taskId);
    return true;
  });
}

/**
 * Hands waiting tasks to their queue again: never dispatched, a job lost from
 * Redis, or a retry that has come due. Adding a job that exists changes nothing.
 */
export async function reconcileTasks(
  maintenance: Maintenance,
  tasksService: TaskService,
  { staleMs }: { staleMs: number },
): Promise<number> {
  // Not handed over recently (for a new task: not changed recently).
  const quiet = lte(sql`coalesce(${tasks.dispatchedAt}, ${tasks.updatedAt})`, ago(staleMs));
  const waiting = await maintenance.discovery.db
    .select({ tenantId: tasks.tenantId, taskId: tasks.id })
    .from(tasks)
    .where(
      or(
        and(inArray(tasks.status, ['PENDING', 'QUEUED']), quiet),
        and(eq(tasks.status, 'RETRY_SCHEDULED'), lte(tasks.nextAttemptAt, ago(staleMs))),
      ),
    )
    .orderBy(sql`coalesce(${tasks.dispatchedAt}, ${tasks.updatedAt})`)
    .limit(BATCH);
  return each(maintenance, waiting, async ({ tenantId, taskId }) => {
    await withTenant(maintenance.database.db, tenantId, (tx) =>
      tx
        .update(tasks)
        .set({ status: 'QUEUED', nextAttemptAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.status, 'RETRY_SCHEDULED'),
            lte(tasks.nextAttemptAt, sql`now()`),
          ),
        ),
    );
    await tasksService.dispatch(tenantId, taskId);
    return true;
  });
}

/** Publishes again events that were published but never routed. */
export async function reconcileEvents(
  maintenance: Maintenance,
  queue: EventQueue,
  { staleMs }: { staleMs: number },
): Promise<number> {
  const { discovery } = maintenance;
  const lost = await discovery.db
    .select({ tenantId: events.tenantId, eventId: events.id })
    .from(events)
    .where(
      and(
        lte(events.publishedAt, ago(staleMs)),
        sql`${events.occurredAt} > now() - ${REPUBLISH_WINDOW}`,
        notExists(
          discovery.db
            .select({ one: sql`1` })
            .from(eventConsumptions)
            .where(
              and(
                eq(eventConsumptions.tenantId, events.tenantId),
                eq(eventConsumptions.eventId, events.id),
                eq(eventConsumptions.consumer, ROUTER_CONSUMER),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(events.occurredAt))
    .limit(BATCH);
  return each(maintenance, lost, async (job) => {
    await queue.publish(job);
    return true;
  });
}

/** Expires approvals nobody decided in time, which cancels their tasks. */
export async function expireApprovals(maintenance: Maintenance, clock: Clock): Promise<number> {
  const due = await maintenance.discovery.db
    .select({ tenantId: approvals.tenantId, approvalId: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.status, 'PENDING'), lte(approvals.expiresAt, sql`now()`)))
    .orderBy(asc(approvals.expiresAt))
    .limit(BATCH);
  return each(maintenance, due, async ({ tenantId, approvalId }) => {
    const result = await withTenant(maintenance.database.db, tenantId, (tx) =>
      settleApproval(tx, { tenantId, approvalId, outcome: 'EXPIRED', now: clock() }),
    );
    return result.kind !== 'unchanged';
  });
}

/**
 * Removes data past its retention period (docs/AGENT_MEMORY.md §4). The system
 * role's policies refuse anything newer, whatever is asked here.
 */
export async function purgeExpired(
  discovery: Database,
  { executionStepDays }: { executionStepDays: number },
): Promise<{ idempotencyKeys: number; sessions: number; executionSteps: number }> {
  const keys = await discovery.db.execute(
    sql`delete from idempotency_keys where expires_at < now()`,
  );
  const sessions = await discovery.db.execute<{ count: string }>(
    sql`select app.purge_dead_sessions() as count`,
  );
  // Only of tasks that can never resume from them.
  const steps = await discovery.db.execute(sql`
    delete from execution_steps where id in (
      select s.id from execution_steps s
        join agent_executions e on e.tenant_id = s.tenant_id and e.id = s.execution_id
        join tasks t on t.tenant_id = e.tenant_id and t.id = e.task_id
       where s.created_at < now() - ${executionStepDays} * interval '1 day'
         and t.status in ('SUCCEEDED', 'CANCELLED')
       limit 5000
    )`);
  return {
    idempotencyKeys: keys.rowCount ?? 0,
    sessions: Number(sessions.rows[0]?.count ?? 0),
    executionSteps: steps.rowCount ?? 0,
  };
}

/** Events recorded but not yet published; used to detect a stuck relay. */
export async function unpublishedBefore(discovery: Database, ageMs: number): Promise<number> {
  return discovery.db.$count(
    events,
    and(isNull(events.publishedAt), lte(events.occurredAt, ago(ageMs))),
  );
}
