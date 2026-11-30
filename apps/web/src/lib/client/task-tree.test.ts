import type { TaskResponse } from '@growthpilot/contracts';
import { describe, expect, it } from 'vitest';

import { taskTree, type TaskNode } from './task-tree.js';

const task = (id: string, parentTaskId: string | null): TaskResponse => ({
  id,
  parentTaskId,
  agentKey: 'system_diagnostic',
  status: 'SUCCEEDED',
  workflowRunId: null,
  attemptCount: 1,
  maxAttempts: 3,
  input: {},
  output: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const shape = (nodes: readonly TaskNode[]): unknown[] =>
  nodes.map((node) => [node.task.id, shape(node.children)]);

describe('taskTree', () => {
  it('nests children under their parents in the given order', () => {
    const tree = taskTree([task('a', null), task('b', 'a'), task('c', 'a'), task('d', 'b')]);
    expect(shape(tree)).toEqual([
      [
        'a',
        [
          ['b', [['d', []]]],
          ['c', []],
        ],
      ],
    ]);
  });

  it('keeps a task whose parent is missing', () => {
    expect(shape(taskTree([task('b', 'gone')]))).toEqual([['b', []]]);
  });

  it('is empty for no tasks', () => {
    expect(taskTree([])).toEqual([]);
  });
});
