import { z } from 'zod';

import { agentKeySchema, microsSchema, timestampSchema, uuidSchema } from '../common.js';
import {
  ACTION_CLASSES,
  APPROVAL_STATUSES,
  EXECUTION_STEP_KINDS,
  POLICY_DECISIONS,
  TOOL_CALL_STATUSES,
} from '../enums.js';
import { executionSummarySchema } from './tasks.js';

/**
 * What one attempt at a task did: its tool calls, the policy engine's decisions
 * and its conversation (FR-EXE-2). Text produced by a model or returned by a tool
 * is untrusted data: clients display it and never interpret it.
 */
const tokens = z.number().int().min(0);

export const policyDecisionSchema = z.object({
  id: uuidSchema,
  tool: z.string().nullable(),
  actionClass: z.enum(ACTION_CLASSES),
  decision: z.enum(POLICY_DECISIONS),
  reasonCode: z.string(),
  policyVersion: z.string(),
  autonomyLevel: z.number().int().min(1).max(3),
  createdAt: timestampSchema,
});

export const toolCallRecordSchema = z.object({
  id: uuidSchema,
  /** The model's identifier for the request; it links the call to the steps. */
  callId: z.string(),
  /** False when an earlier attempt asked for the call and this one continued it. */
  requestedHere: z.boolean(),
  tool: z.string(),
  actionClass: z.enum(ACTION_CLASSES),
  status: z.enum(TOOL_CALL_STATUSES),
  input: z.unknown(),
  result: z.object({ content: z.string(), isError: z.boolean() }).nullable(),
  latencyMs: z.number().int().min(0).nullable(),
  createdAt: timestampSchema,
  /** The decision recorded when the call was first requested. */
  policyDecisionId: uuidSchema,
  approval: z.object({ id: uuidSchema, status: z.enum(APPROVAL_STATUSES) }).nullable(),
});

export const executionDetailResponseSchema = executionSummarySchema.extend({
  taskId: uuidSchema,
  agentKey: agentKeySchema,
  agentVersion: z.string(),
  /** The models that answered; empty once retention removes the steps. */
  models: z.array(z.string()),
  traceId: z.string().nullable(),
  cacheReadTokens: tokens,
  costMicros: microsSchema,
  toolCalls: z.array(toolCallRecordSchema),
  /**
   * Every decision taken during this attempt, plus the original decision of any
   * call it continued.
   */
  policyDecisions: z.array(policyDecisionSchema),
});

export const executionStepSchema = z.object({
  stepNo: z.number().int().min(0),
  kind: z.enum(EXECUTION_STEP_KINDS),
  createdAt: timestampSchema,
  latencyMs: z.number().int().min(0).nullable(),
  /** Input plus output tokens of a model turn. */
  tokens: tokens.nullable(),
  /** What was said to the model, or what it answered. */
  text: z.string().nullable(),
  model: z.string().nullable(),
  stopReason: z.string().nullable(),
  toolCalls: z.array(z.object({ callId: z.string(), name: z.string(), input: z.unknown() })),
  toolResults: z.array(z.object({ callId: z.string(), content: z.string(), isError: z.boolean() })),
});

/** Bounded by the agent's turn limit, so not paginated. Empty once retention removes steps. */
export const executionStepListResponseSchema = z.object({ data: z.array(executionStepSchema) });

export type PolicyDecisionRecord = z.infer<typeof policyDecisionSchema>;
export type ToolCallRecord = z.infer<typeof toolCallRecordSchema>;
export type ExecutionDetailResponse = z.infer<typeof executionDetailResponseSchema>;
export type ExecutionStep = z.infer<typeof executionStepSchema>;
export type ExecutionStepListResponse = z.infer<typeof executionStepListResponseSchema>;
