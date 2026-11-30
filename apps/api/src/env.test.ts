import { loadEnv } from '@growthpilot/config/env';
import { describe, expect, it } from 'vitest';

import {
  apiEnvSchema,
  authSettings,
  diagnosticAgentsEnabled,
  pipelineImportEnabled,
} from './env.js';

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

  it('switches diagnostic agents off in production unless asked', () => {
    const enabled = (source: Record<string, string>) =>
      diagnosticAgentsEnabled(loadEnv(apiEnvSchema, source));
    expect(enabled(base)).toBe(true);
    expect(enabled(production)).toBe(false);
    expect(enabled({ ...production, DIAGNOSTIC_AGENTS_ENABLED: 'true' })).toBe(true);
    expect(enabled({ ...base, DIAGNOSTIC_AGENTS_ENABLED: 'false' })).toBe(false);
  });

  it('switches pipeline imports off in production unless asked', () => {
    const enabled = (source: Record<string, string>) =>
      pipelineImportEnabled(loadEnv(apiEnvSchema, source));
    expect(enabled(base)).toBe(true);
    expect(enabled(production)).toBe(false);
    expect(enabled({ ...production, PIPELINE_IMPORT_ENABLED: 'true' })).toBe(true);
    expect(enabled({ ...base, PIPELINE_IMPORT_ENABLED: 'false' })).toBe(false);
  });

  it('limits how often work is started, with configurable limits', () => {
    expect(settings(production).limits.runStartsPerTenant).toEqual({
      perMinute: 30,
      perDay: 1_000,
    });
    expect(
      settings({ ...production, RUN_STARTS_PER_MINUTE: '5', RUN_STARTS_PER_DAY: '50' }).limits
        .runStartsPerTenant,
    ).toEqual({ perMinute: 5, perDay: 50 });
    expect(() => settings({ ...base, RUN_STARTS_PER_MINUTE: '0' })).toThrow(
      /RUN_STARTS_PER_MINUTE/,
    );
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
