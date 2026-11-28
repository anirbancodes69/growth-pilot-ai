import { baseEnvSchema, postgresUrl, redisUrl } from '@growthpilot/config/env';

/** Configuration common to every server-side process. */
export const serviceEnvSchema = baseEnvSchema.extend({
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
});
