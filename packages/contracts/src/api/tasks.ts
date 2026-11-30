import { z } from 'zod';

import { agentKeySchema, microsSchema, timestampSchema, uuidSchema } from '../common.js';
import { EXECUTION_STATUSES, TASK_STATUSES, WORKFLOW_RUN_STATUSES } from '../enums.js';

/** Request and response contracts for tasks and workflow runs. */
export const createTaskRequestSchema = z.strictObject({
  agentKey: agentKeySchema,
  /** Validated again against the agent's own input schema. */
  input: z.record(z.string(), z.unknown()),
  workflowRunId: uuidSchema.optional(),
  dedupeKey: z.string().min(1).max(200).optional(),
  priority: z.number().int().min(0).max(10).optional(),
});

const errorSummarySchema = z.object({
  name: z.string(),
  message: z.string(),
  retryable: z.boolean(),
});

export const taskResponseSchema = z.object({
  id: uuidSchema,
  agentKey: agentKeySchema,
  status: z.enum(TASK_STATUSES),
  workflowRunId: uuidSchema.nullable(),
  attemptCount: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  input: z.record(z.string(), z.unknown()),
  output: z.record(z.string(), z.unknown()).nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** The task that asked for this one; null for a task a person or schedule created. */
  parentTaskId: uuidSchema.nullable().optional(),
  depth: z.number().int().min(0).optional(),
  /** The most recent failure, also when a later attempt is still to come. */
  lastError: errorSummarySchema.nullable().optional(),
});

export const createWorkflowRunRequestSchema = z.strictObject({
  kind: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
  input: z.record(z.string(), z.unknown()),
  /** Required: no run executes without a spending ceiling. */
  budgetMicros: microsSchema,
  maxTasks: z.number().int().min(1).max(500).optional(),
});

export const workflowRunResponseSchema = z.object({
  id: uuidSchema,
  kind: z.string(),
  status: z.enum(WORKFLOW_RUN_STATUSES),
  input: z.record(z.string(), z.unknown()),
  budgetMicros: microsSchema,
  spentMicros: microsSchema,
  maxTasks: z.number().int().min(1),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const executionSummarySchema = z.object({
  id: uuidSchema,
  attempt: z.number().int().min(1),
  status: z.enum(EXECUTION_STATUSES),
  startedAt: timestampSchema,
  finishedAt: timestampSchema.nullable(),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  costMicros: microsSchema.optional(),
  error: errorSummarySchema.nullable(),
});

export const taskDetailResponseSchema = taskResponseSchema.extend({
  cancelRequested: z.boolean(),
  lastError: errorSummarySchema.nullable(),
  executions: z.array(executionSummarySchema),
});

const pageLimit = z.coerce.number().int().min(1).max(200).default(50);
const cursor = z.string().min(1).max(100).optional();

export const listTasksQuerySchema = z.strictObject({
  status: z.enum(TASK_STATUSES).optional(),
  agentKey: agentKeySchema.optional(),
  workflowRunId: uuidSchema.optional(),
  limit: pageLimit,
  cursor,
});

export const taskListResponseSchema = z.object({
  data: z.array(taskResponseSchema),
  nextCursor: z.string().nullable(),
});

export const listWorkflowRunsQuerySchema = z.strictObject({
  status: z.enum(WORKFLOW_RUN_STATUSES).optional(),
  limit: pageLimit,
  cursor,
});

export const workflowRunListResponseSchema = z.object({
  data: z.array(workflowRunResponseSchema),
  nextCursor: z.string().nullable(),
});

export const workflowRunDetailResponseSchema = workflowRunResponseSchema.extend({
  tasks: z.array(taskResponseSchema),
});

export type CreateTaskRequest = z.output<typeof createTaskRequestSchema>;
export type CreateWorkflowRunRequest = z.output<typeof createWorkflowRunRequestSchema>;
export type TaskResponse = z.infer<typeof taskResponseSchema>;
export type TaskDetailResponse = z.infer<typeof taskDetailResponseSchema>;
export type ListTasksQuery = z.output<typeof listTasksQuerySchema>;
export type WorkflowRunResponse = z.infer<typeof workflowRunResponseSchema>;
export type WorkflowRunDetailResponse = z.infer<typeof workflowRunDetailResponseSchema>;
export type ListWorkflowRunsQuery = z.output<typeof listWorkflowRunsQuerySchema>;
