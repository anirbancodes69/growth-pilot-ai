import { port } from '@growthpilot/config/env';
import { serviceEnvSchema } from '@growthpilot/platform';
import { z } from 'zod';

import { DEFAULT_LIMITS, type AuthSettings } from './auth/settings.js';

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');
const LOCAL_ORIGINS = 'http://127.0.0.1:3000,http://localhost:3000';

const origins = z
  .string()
  .transform((value) => value.split(',').map((item) => item.trim()))
  .pipe(
    z.array(
      z
        .url({ protocol: /^https?$/ })
        .refine((value) => URL.canParse(value) && new URL(value).origin === value, {
          error: 'must be an origin such as https://app.example.com (no path or trailing slash)',
        }),
    ),
  );

export const apiEnvSchema = serviceEnvSchema
  .extend({
    API_HOST: z.string().default('0.0.0.0'),
    API_PORT: port.default(3001),
    APP_ORIGINS: origins.optional(),
    SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(1_440).default(720),
    SESSION_ABSOLUTE_TIMEOUT_HOURS: z.coerce.number().int().min(1).max(720).default(336),
    SESSION_COOKIE_SECURE: flag.optional(),
    /** Defaults to open in development and closed in production. */
    REGISTRATION_ENABLED: flag.optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** Limits per tenant on starting tasks, workflow runs and manual retries. */
    RUN_STARTS_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).optional(),
    RUN_STARTS_PER_DAY: z.coerce.number().int().min(1).max(1_000_000).optional(),
    /**
     * Whether people may start the diagnostic agent, which can occupy workers on
     * purpose. Defaults to on in development and off in production.
     */
    DIAGNOSTIC_AGENTS_ENABLED: flag.optional(),
    /**
     * Whether people may import prospects and conversations. Defaults to on in
     * development and off in production: real personal data waits until retention
     * and deletion are decided (OD-013).
     */
    PIPELINE_IMPORT_ENABLED: flag.optional(),
  })
  .superRefine((env, context) => {
    if (env.NODE_ENV !== 'production') return;
    if (!env.APP_ORIGINS) {
      context.addIssue({
        code: 'custom',
        path: ['APP_ORIGINS'],
        message: 'is required in production',
      });
    }
    if (env.SESSION_COOKIE_SECURE === false) {
      context.addIssue({
        code: 'custom',
        path: ['SESSION_COOKIE_SECURE'],
        message: 'must not be false in production',
      });
    }
  });

export const diagnosticAgentsEnabled = (env: z.output<typeof apiEnvSchema>): boolean =>
  env.DIAGNOSTIC_AGENTS_ENABLED ?? env.NODE_ENV !== 'production';

export const pipelineImportEnabled = (env: z.output<typeof apiEnvSchema>): boolean =>
  env.PIPELINE_IMPORT_ENABLED ?? env.NODE_ENV !== 'production';

export function authSettings(env: z.output<typeof apiEnvSchema>): AuthSettings {
  const production = env.NODE_ENV === 'production';
  return {
    allowedOrigins: env.APP_ORIGINS ?? LOCAL_ORIGINS.split(','),
    sessionIdleMs: env.SESSION_IDLE_TIMEOUT_MINUTES * 60_000,
    sessionAbsoluteMs: env.SESSION_ABSOLUTE_TIMEOUT_HOURS * 3_600_000,
    cookieSecure: env.SESSION_COOKIE_SECURE ?? production,
    registrationEnabled: env.REGISTRATION_ENABLED ?? !production,
    limits: {
      ...DEFAULT_LIMITS,
      runStartsPerTenant: {
        perMinute: env.RUN_STARTS_PER_MINUTE ?? DEFAULT_LIMITS.runStartsPerTenant.perMinute,
        perDay: env.RUN_STARTS_PER_DAY ?? DEFAULT_LIMITS.runStartsPerTenant.perDay,
      },
    },
    redisKeyPrefix: 'auth',
  };
}
