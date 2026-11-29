import { z } from 'zod';

import { agentKeySchema, microsSchema, timestampSchema, uuidSchema } from '../common.js';
import { ACTION_CLASSES, APPROVAL_STATUSES } from '../enums.js';

/** What a person needs to see to decide (docs/AUTONOMY_POLICY.md §4.4). */
export const approvalResponseSchema = z.object({
  id: uuidSchema,
  status: z.enum(APPROVAL_STATUSES),
  taskId: uuidSchema,
  agentKey: agentKeySchema,
  agentVersion: z.string().nullable(),
  actionClass: z.enum(ACTION_CLASSES),
  /** Exactly what will happen if approved. */
  action: z.object({ tool: z.string(), input: z.unknown() }),
  /** Why the policy engine requires a person. */
  reasonCode: z.string(),
  /** What the task has cost so far. */
  taskCostMicros: microsSchema,
  /** Whether the caller's role may decide this one. */
  canResolve: z.boolean(),
  requestedAt: timestampSchema,
  expiresAt: timestampSchema,
  resolvedBy: uuidSchema.nullable(),
  resolvedAt: timestampSchema.nullable(),
  decisionReason: z.string().nullable(),
});

export const listApprovalsQuerySchema = z.strictObject({
  status: z.enum(APPROVAL_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(100).optional(),
});

export const approvalListResponseSchema = z.object({
  data: z.array(approvalResponseSchema),
  nextCursor: z.string().nullable(),
});

export const resolveApprovalRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(1_000),
});

export type ApprovalResponse = z.infer<typeof approvalResponseSchema>;
export type ListApprovalsQuery = z.output<typeof listApprovalsQuerySchema>;
export type ResolveApprovalRequest = z.output<typeof resolveApprovalRequestSchema>;
