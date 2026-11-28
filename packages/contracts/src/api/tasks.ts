import { z } from 'zod';

import { agentKeySchema, microsSchema, timestampSchema, uuidSchema } from '../common.js';
import { TASK_STATUSES, WORKFLOW_RUN_STATUSES } from '../enums.js';

/** Request and response contracts for tasks and workflow runs (implemented in GP-1.14). */
export const createTaskRequestSchema = z.strictObject({
  agentKey: agentKeySchema,
  /** Validated again against the agent's own input schema. */
  input: z.record(z.string(), z.unknown()),
  workflowRunId: uuidSchema.optional(),
  dedupeKey: z.string().min(1).max(200).optional(),
  priority: z.number().int().min(0).max(10).optional(),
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
