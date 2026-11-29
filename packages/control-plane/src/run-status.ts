import { schema, type TenantTransaction } from '@growthpilot/db';
import { eq } from 'drizzle-orm';

import { isFinished } from './task-state.js';

const { workflowRuns, tasks } = schema;

/**
 * Derives a workflow run's status from its tasks. Call in the transaction that
 * changed a task; the run row is locked so concurrent updates take turns.
 * A cancelled run stays cancelled.
 */
export async function refreshRunStatus(
  tx: TenantTransaction,
  workflowRunId: string | null,
): Promise<void> {
  if (!workflowRunId) return;
  const [run] = await tx
    .select()
    .from(workflowRuns)
    .where(eq(workflowRuns.id, workflowRunId))
    .for('update');
  if (!run || run.status === 'CANCELLED') return;

  const rows = await tx
    .select({ status: tasks.status, attempts: tasks.attemptCount })
    .from(tasks)
    .where(eq(tasks.workflowRunId, workflowRunId));
  const unfinished = rows.some((row) => !isFinished(row.status));
  const status = unfinished
    ? rows.some((row) => row.attempts > 0)
      ? 'RUNNING'
      : 'PENDING'
    : rows.some((row) => row.status === 'FAILED' || row.status === 'DEAD_LETTERED')
      ? 'FAILED'
      : rows.every((row) => row.status === 'CANCELLED')
        ? 'CANCELLED'
        : 'SUCCEEDED';
  if (status !== run.status) {
    await tx
      .update(workflowRuns)
      .set({ status, updatedAt: new Date() })
      .where(eq(workflowRuns.id, workflowRunId));
  }
}
