import type { TaskResponse, WorkflowRunResponse } from '@growthpilot/contracts';
import type { schema } from '@growthpilot/db';

export type TaskRow = typeof schema.tasks.$inferSelect;
export type WorkflowRunRow = typeof schema.workflowRuns.$inferSelect;

export const toTaskResponse = (task: TaskRow): TaskResponse => ({
  id: task.id,
  agentKey: task.agentKey,
  status: task.status,
  workflowRunId: task.workflowRunId,
  attemptCount: task.attemptCount,
  maxAttempts: task.maxAttempts,
  input: task.input as Record<string, unknown>,
  output: task.output as Record<string, unknown> | null,
  createdAt: task.createdAt.toISOString(),
  updatedAt: task.updatedAt.toISOString(),
  parentTaskId: task.parentTaskId,
  depth: task.depth,
  lastError: task.lastError as TaskResponse['lastError'],
});

export const toWorkflowRunResponse = (run: WorkflowRunRow): WorkflowRunResponse => ({
  id: run.id,
  kind: run.kind,
  status: run.status,
  input: run.input as Record<string, unknown>,
  budgetMicros: run.budgetMicros.toString(),
  spentMicros: run.spentMicros.toString(),
  maxTasks: run.maxTasks,
  createdAt: run.createdAt.toISOString(),
  updatedAt: run.updatedAt.toISOString(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Cursors are opaque to clients. IDs are UUIDv7, so ID order is creation order. */
export const encodeCursor = (id: string): string => Buffer.from(id).toString('base64url');

export function decodeCursor(cursor: string): string | undefined {
  const id = Buffer.from(cursor, 'base64url').toString();
  return UUID.test(id) ? id : undefined;
}
