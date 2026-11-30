import { z } from 'zod';

import { agentKeySchema, microsSchema, timestampSchema } from '../common.js';
import { ALERT_RULES } from '../enums.js';

const count = z.number().int().min(0);
const duration = z.number().min(0).nullable();

export const monitoringQuerySchema = z.strictObject({
  /** How far back to look. Alerts use their own fixed periods. */
  windowMinutes: z.coerce.number().int().min(5).max(10_080).default(1_440),
});

export const alertSchema = z.object({
  rule: z.enum(ALERT_RULES),
  /** Null when the alert is not about one agent. */
  agentKey: agentKeySchema.nullable(),
  message: z.string(),
});

export const agentHealthResponseSchema = z.object({
  generatedAt: timestampSchema,
  windowMinutes: count,
  agents: z.array(
    z.object({
      agentKey: agentKeySchema,
      pausedAt: timestampSchema.nullable(),
      pausedReason: z.string().nullable(),
      /** Tasks created in the window, by their present status. */
      tasks: z.array(z.object({ status: z.string(), count })),
      executions: z.object({
        finished: count,
        succeeded: count,
        failed: count,
        failureRate: z.number().min(0).max(1).nullable(),
        p50Ms: duration,
        p95Ms: duration,
        /** Executions that were not their task's first attempt. */
        retries: count,
        inputTokens: count,
        outputTokens: count,
        cacheReadTokens: count,
        costMicros: microsSchema,
      }),
      policyDenials: z.array(z.object({ reasonCode: z.string(), count })),
      approvals: z.object({ pending: count, meanWaitSeconds: duration }),
    }),
  ),
  workflows: z.array(z.object({ kind: z.string(), finished: count, p50Ms: duration })),
  alerts: z.array(alertSchema),
});

export const queueHealthResponseSchema = z.object({
  generatedAt: timestampSchema,
  queues: z.array(
    z.object({
      agentKey: agentKeySchema,
      queued: count,
      running: count,
      retryScheduled: count,
      waitingApproval: count,
      deadLettered: count,
      oldestQueuedSeconds: duration,
    }),
  ),
  events: z.object({ unpublished: count, oldestUnpublishedSeconds: duration }),
});

export type MonitoringQuery = z.output<typeof monitoringQuerySchema>;
export type Alert = z.infer<typeof alertSchema>;
export type AgentHealthResponse = z.infer<typeof agentHealthResponseSchema>;
export type QueueHealthResponse = z.infer<typeof queueHealthResponseSchema>;
