import { loadEnv } from '@growthpilot/config/env';
import { describe, expect, it } from 'vitest';

import { apiEnvSchema, authSettings } from './env.js';

const base = { DATABASE_URL: 'postgres://a:b@db/x', REDIS_URL: 'redis://redis' };
const production = { ...base, NODE_ENV: 'production', APP_ORIGINS: 'https://app.example.com' };
const settings = (source: Record<string, string>) => authSettings(loadEnv(apiEnvSchema, source));

describe('API configuration', () => {
  it('is convenient in development', () => {
    expect(settings(base)).toMatchObject({
      cookieSecure: false,
      registrationEnabled: true,
      allowedOrigins: ['http://127.0.0.1:3000', 'http://localhost:3000'],
      sessionIdleMs: 12 * 3_600_000,
      sessionAbsoluteMs: 14 * 24 * 3_600_000,
    });
  });

  it('is closed by default in production', () => {
    expect(settings(production)).toMatchObject({
      cookieSecure: true,
      registrationEnabled: false,
      allowedOrigins: ['https://app.example.com'],
    });
  });

  it('requires explicit origins in production', () => {
    expect(() => settings({ ...base, NODE_ENV: 'production' })).toThrow(/APP_ORIGINS/);
  });

  it('refuses insecure cookies in production', () => {
    expect(() => settings({ ...production, SESSION_COOKIE_SECURE: 'false' })).toThrow(
      /SESSION_COOKIE_SECURE/,
    );
  });

  it.each(['https://app.example.com/', 'https://app.example.com/x', 'ftp://x', '*'])(
    'rejects %j as an origin',
    (value) => {
      expect(() => settings({ ...base, APP_ORIGINS: value })).toThrow(/APP_ORIGINS/);
    },
  );
});
