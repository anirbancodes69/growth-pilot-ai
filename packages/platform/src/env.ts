import { baseEnvSchema, postgresUrl, redisUrl } from '@growthpilot/config/env';
import { z } from 'zod';

/** Configuration common to every server-side process. */
export const serviceEnvSchema = baseEnvSchema.extend({
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
  /** Where traces are sent (OTLP/HTTP). Unset: tracing is off. */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
});
