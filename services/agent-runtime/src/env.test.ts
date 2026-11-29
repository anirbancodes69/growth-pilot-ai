import { loadEnv } from '@growthpilot/config/env';
import { describe, expect, it } from 'vitest';

import { runtimeEnvSchema } from './env.js';

const base = { DATABASE_URL: 'postgres://a:b@db/x', REDIS_URL: 'redis://redis' };
const load = (source: Record<string, string>) => loadEnv(runtimeEnvSchema, source);

describe('agent runtime configuration', () => {
  it('never calls a paid model unless asked to', () => {
    expect(load(base).LLM_PROVIDER).toBeUndefined();
    expect(load({ ...base, ANTHROPIC_API_KEY: 'k' }).LLM_PROVIDER).toBeUndefined();
  });

  it('requires an API key for the Claude API', () => {
    expect(() => load({ ...base, LLM_PROVIDER: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('requires an explicit provider in production', () => {
    expect(() => load({ ...base, NODE_ENV: 'production' })).toThrow(/LLM_PROVIDER/);
    expect(load({ ...base, NODE_ENV: 'production', LLM_PROVIDER: 'simulated' }).LLM_PROVIDER).toBe(
      'simulated',
    );
  });

  it('parses the queue list', () => {
    expect(load({ ...base, AGENT_QUEUES: ' a, b ,' }).AGENT_QUEUES).toEqual(['a', 'b']);
  });

  it.each(['1', '601', 'abc'])('rejects a lease of %j seconds', (value) => {
    expect(() => load({ ...base, TASK_LEASE_SECONDS: value })).toThrow(/TASK_LEASE_SECONDS/);
  });
});
