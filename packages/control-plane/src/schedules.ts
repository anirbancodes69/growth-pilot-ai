// Runs due schedules (docs/ORCHESTRATION.md §11). Firing a schedule and moving it
// on commit together, so each firing creates its work exactly once. Firings
// missed while the scheduler was down are collapsed into one.
import { createWorkflowRunRequestSchema, agentKeySchema } from '@growthpilot/contracts';
import { recordAudit, schema, withTenant, type TenantTransaction } from '@growthpilot/db';
import { AppError, ValidationError, type Clock } from '@growthpilot/shared';
import { CronExpressionParser } from 'cron-parser';
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';

import type { Maintenance } from './maintenance.js';
import type { ScheduleTarget, TaskService } from './task-service.js';

const { schedules } = schema;

type ScheduleRow = typeof schedules.$inferSelect;

const taskTarget = z.strictObject({
  agentKey: agentKeySchema,
  input: z.record(z.string(), z.unknown()),
});

const invalid = (message: string) => new ValidationError(message);

/** The next time after `after` that the expression fires, in the schedule's time zone. */
export function nextRun(cron: string, timezone: string, after: Date): Date {
  // Five fields only: nothing fires more than once a minute.
  if (cron.trim().split(/\s+/).length !== 5) throw invalid('A schedule needs five cron fields');
  try {
    return CronExpressionParser.parse(cron, { currentDate: after, tz: timezone }).next().toDate();
  } catch {
    throw invalid('The cron expression or time zone is not valid');
  }
}

function targetOf(row: ScheduleRow): ScheduleTarget {
  if (row.targetKind === 'task') {
    const parsed = taskTarget.safeParse(row.targetInput);
    if (parsed.success) return { kind: 'task', ...parsed.data };
  } else {
    const parsed = createWorkflowRunRequestSchema.safeParse(row.targetInput);
    if (parsed.success) return { kind: 'workflow_run', request: parsed.data };
  }
  throw invalid('The schedule does not describe a valid target');
}

type Fired = { readonly taskId: string } | undefined;

/** Fires one schedule if it is due; returns the task to dispatch. */
async function fire(
  tx: TenantTransaction,
  tasksService: TaskService,
  tenantId: string,
  scheduleId: string,
  now: Date,
): Promise<Fired> {
  const [row] = await tx
    .select()
    .from(schedules)
    .where(and(eq(schedules.id, scheduleId), eq(schedules.enabled, true)))
    .for('update', { skipLocked: true });
  if (!row || (row.nextRunAt && row.nextRunAt > now)) return undefined;

  const move = (changes: Partial<ScheduleRow>) =>
    tx
      .update(schedules)
      .set({ ...changes, updatedAt: now })
      .where(eq(schedules.id, scheduleId));
  const note = (action: string, reason: string) =>
    recordAudit(tx, {
      tenantId,
      actorKind: 'system',
      actorId: 'scheduler',
      action,
      targetRef: { type: 'schedule', id: scheduleId },
      metadata: { reason },
    });
  const disable = async (reason: string) => {
    await move({ enabled: false, nextRunAt: null });
    await note('schedule.disabled', reason);
    return undefined;
  };

  let next: Date;
  let target: ScheduleTarget;
  try {
    next = nextRun(row.cron, row.timezone, now);
    target = targetOf(row);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return disable(error.message);
  }
  // A new schedule waits for its first firing time.
  if (!row.nextRunAt) {
    await move({ nextRunAt: next });
    return undefined;
  }
  try {
    // A savepoint: a refused target leaves the schedule movable.
    const taskId = await tx.transaction((nested) =>
      tasksService.insertScheduled(nested, tenantId, target, {
        kind: 'system',
        id: 'scheduler',
      }),
    );
    await move({ lastRunAt: now, nextRunAt: next });
    return { taskId };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // Invalid for good: stop. Refused for now (a disabled agent): skip this firing.
    if (error instanceof ValidationError) return disable(error.message);
    await move({ nextRunAt: next });
    await note('schedule.skipped', error.message);
    return undefined;
  }
}

export async function runDueSchedules(
  maintenance: Maintenance,
  tasksService: TaskService,
  clock: Clock,
): Promise<number> {
  const now = new Date(clock());
  const due = await maintenance.discovery.db
    .select({ tenantId: schedules.tenantId, scheduleId: schedules.id })
    .from(schedules)
    .where(
      and(
        eq(schedules.enabled, true),
        or(isNull(schedules.nextRunAt), lte(schedules.nextRunAt, now)),
      ),
    )
    .orderBy(asc(schedules.nextRunAt))
    .limit(500);
  let created = 0;
  for (const { tenantId, scheduleId } of due) {
    try {
      const fired = await withTenant(maintenance.database.db, tenantId, (tx) =>
        fire(tx, tasksService, tenantId, scheduleId, now),
      );
      if (fired) {
        created += 1;
        await tasksService.dispatch(tenantId, fired.taskId);
      }
    } catch (error) {
      maintenance.logger.error({ err: error, tenantId, scheduleId }, 'could not run schedule');
    }
  }
  return created;
}
