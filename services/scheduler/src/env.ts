import { postgresUrl } from '@growthpilot/config/env';
import { workerEnvSchema } from '@growthpilot/platform';
import { z } from 'zod';

export const schedulerEnvSchema = workerEnvSchema.extend({
  /** The system role: finds due work in any tenant (ADR-0020). */
  DATABASE_SYSTEM_URL: postgresUrl,
  OUTBOX_POLL_MS: z.coerce.number().int().min(50).max(60_000).default(500),
  QUEUE_PREFIX: z.string().optional(),
});
