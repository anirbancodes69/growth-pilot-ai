import { describe, expect, it } from 'vitest';

import { testStackEnv } from './test-env.js';

const valid = {
  TEST_DATABASE_ADMIN_URL: 'postgres://u:p@postgres-test:5432/db',
  TEST_REDIS_URL: 'redis://redis-test:6379',
  TEST_MAILPIT_URL: 'http://mailpit-test:8025',
};

describe('testStackEnv', () => {
  it('accepts the test stack hosts', () => {
    expect(testStackEnv(valid)).toEqual(valid);
  });

  it('refuses development or remote hosts', () => {
    expect(() =>
      testStackEnv({ ...valid, TEST_DATABASE_ADMIN_URL: 'postgres://u:p@postgres:5432/db' }),
    ).toThrow(/must point at the test stack/);
    expect(() =>
      testStackEnv({ ...valid, TEST_REDIS_URL: 'redis://prod.example.com:6379' }),
    ).toThrow(/prod\.example\.com/);
  });

  it('requires every variable', () => {
    expect(() => testStackEnv({})).toThrow(/TEST_DATABASE_ADMIN_URL/);
  });
});
