import { loadEnv, postgresUrl, redisUrl, type EnvSource } from '@growthpilot/config/env';
import { z } from 'zod';

const testStackSchema = z.object({
  TEST_DATABASE_ADMIN_URL: postgresUrl,
  TEST_REDIS_URL: redisUrl,
  TEST_MAILPIT_URL: z.url(),
});

const ALLOWED_HOSTS = new Set(['postgres-test', 'redis-test', 'mailpit-test']);

/**
 * Connection settings for the isolated test stack (docker-compose.test.yml).
 * Refuses any other host so a test can never run against development or
 * production data.
 */
export function testStackEnv(source: EnvSource = process.env) {
  const env = loadEnv(testStackSchema, source);
  for (const [name, value] of Object.entries(env)) {
    const host = new URL(value).hostname;
    if (!ALLOWED_HOSTS.has(host)) {
      throw new Error(`${name} must point at the test stack (run \`make test\`), not "${host}"`);
    }
  }
  return env;
}
