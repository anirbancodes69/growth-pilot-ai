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

export function authSettings(env: z.output<typeof apiEnvSchema>): AuthSettings {
  const production = env.NODE_ENV === 'production';
  return {
    allowedOrigins: env.APP_ORIGINS ?? LOCAL_ORIGINS.split(','),
    sessionIdleMs: env.SESSION_IDLE_TIMEOUT_MINUTES * 60_000,
    sessionAbsoluteMs: env.SESSION_ABSOLUTE_TIMEOUT_HOURS * 3_600_000,
    cookieSecure: env.SESSION_COOKIE_SECURE ?? production,
    registrationEnabled: env.REGISTRATION_ENABLED ?? !production,
    limits: DEFAULT_LIMITS,
    redisKeyPrefix: 'auth',
  };
}
