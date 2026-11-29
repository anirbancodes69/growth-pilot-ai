import { schema, type TenantTransaction } from '@growthpilot/db';
import { InternalError } from '@growthpilot/shared';
import { and, eq } from 'drizzle-orm';

const { tasks } = schema;

/** This worker no longer owns the task: it must stop and write nothing more. */
export class LeaseLostError extends InternalError {
  constructor() {
    super('The task lease was lost');
  }
}

export interface Lease {
  readonly taskId: string;
  /** Unique to one execution, so a stalled worker can never pass for its successor. */
  readonly owner: string;
}

/**
 * Fencing: call first in any transaction that records progress. The share lock
 * keeps the task from being taken over until the transaction commits.
 */
export async function assertLease(tx: TenantTransaction, { taskId, owner }: Lease): Promise<void> {
  const rows = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.leaseOwner, owner), eq(tasks.status, 'RUNNING')))
    .for('share');
  if (rows.length === 0) throw new LeaseLostError();
}
