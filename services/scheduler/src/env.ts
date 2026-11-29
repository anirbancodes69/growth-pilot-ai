import { postgresUrl } from '@growthpilot/config/env';
import { workerEnvSchema } from '@growthpilot/platform';
import { z } from 'zod';

export const schedulerEnvSchema = workerEnvSchema.extend({
  /** The system role: finds due work in any tenant (ADR-0020). */
  DATABASE_SYSTEM_URL: postgresUrl,
  OUTBOX_POLL_MS: z.coerce.number().int().min(50).max(60_000).default(500),
  /** How long a waiting task or unrouted event is left alone before it is re-sent. */
  RECONCILE_AFTER_SECONDS: z.coerce.number().int().min(2).max(3_600).default(60),
  /** Execution history older than this is purged (docs/AGENT_MEMORY.md §4). */
  EXECUTION_STEP_RETENTION_DAYS: z.coerce.number().int().min(30).max(3_650).default(90),
  QUEUE_PREFIX: z.string().optional(),
});
