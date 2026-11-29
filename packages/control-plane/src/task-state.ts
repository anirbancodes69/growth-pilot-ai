import type { TaskStatus } from '@growthpilot/contracts';

/** The task state machine (docs/AGENT_LIFECYCLE.md §2). */
export const TASK_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  PENDING: ['QUEUED', 'CANCELLED'],
  QUEUED: ['RUNNING', 'CANCELLED'],
  RUNNING: [
    'SUCCEEDED',
    'WAITING_APPROVAL',
    'RETRY_SCHEDULED',
    'FAILED',
    'DEAD_LETTERED',
    'CANCELLED',
    // The lease expired or the worker released the task.
    'QUEUED',
  ],
  WAITING_APPROVAL: ['QUEUED', 'CANCELLED'],
  RETRY_SCHEDULED: ['QUEUED', 'CANCELLED'],
  SUCCEEDED: [],
  // Terminal for automation; an operator may retry.
  FAILED: ['QUEUED'],
  DEAD_LETTERED: ['QUEUED', 'CANCELLED'],
  CANCELLED: [],
};

export const canTransition = (from: TaskStatus, to: TaskStatus): boolean =>
  TASK_TRANSITIONS[from].includes(to);

/** No automatic processing will happen from these. */
export const FINISHED_STATUSES = [
  'SUCCEEDED',
  'FAILED',
  'DEAD_LETTERED',
  'CANCELLED',
] as const satisfies readonly TaskStatus[];

export const isFinished = (status: TaskStatus): boolean =>
  (FINISHED_STATUSES as readonly TaskStatus[]).includes(status);
