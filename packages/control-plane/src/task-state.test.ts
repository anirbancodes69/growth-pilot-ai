import { TASK_STATUSES, type TaskStatus } from '@growthpilot/contracts';
import { describe, expect, it } from 'vitest';

import { canTransition, isFinished } from './task-state.js';

// Every allowed transition from docs/AGENT_LIFECYCLE.md §2, written out independently.
const allowed = new Set([
  'PENDING>QUEUED',
  'PENDING>CANCELLED',
  'QUEUED>RUNNING',
  'QUEUED>CANCELLED',
  'RUNNING>SUCCEEDED',
  'RUNNING>WAITING_APPROVAL',
  'RUNNING>RETRY_SCHEDULED',
  'RUNNING>FAILED',
  'RUNNING>DEAD_LETTERED',
  'RUNNING>CANCELLED',
  'RUNNING>QUEUED',
  'WAITING_APPROVAL>QUEUED',
  'WAITING_APPROVAL>CANCELLED',
  'RETRY_SCHEDULED>QUEUED',
  'RETRY_SCHEDULED>CANCELLED',
  'FAILED>QUEUED',
  'DEAD_LETTERED>QUEUED',
  'DEAD_LETTERED>CANCELLED',
]);

const pairs = TASK_STATUSES.flatMap((from) =>
  TASK_STATUSES.map((to): [TaskStatus, TaskStatus] => [from, to]),
);

describe('task state machine', () => {
  it.each(pairs)('%s → %s', (from, to) => {
    expect(canTransition(from, to)).toBe(allowed.has(`${from}>${to}`));
  });

  it('knows which statuses are finished', () => {
    expect(TASK_STATUSES.filter(isFinished)).toEqual([
      'SUCCEEDED',
      'FAILED',
      'DEAD_LETTERED',
      'CANCELLED',
    ]);
  });
});
