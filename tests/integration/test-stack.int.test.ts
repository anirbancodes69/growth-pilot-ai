import { testStackEnv, waitFor } from '@growthpilot/testing';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const env = testStackEnv();

describe('test stack infrastructure', () => {
  const database = new pg.Client({ connectionString: env.TEST_DATABASE_ADMIN_URL });
  const redis = new Redis(env.TEST_REDIS_URL, { lazyConnect: true });

  beforeAll(async () => {
    await database.connect();
    await redis.connect();
  });

  afterAll(async () => {
    await database.end();
    redis.disconnect();
  });

  it('has the required PostgreSQL extensions', async () => {
    const result = await database.query<{ extname: string }>(
      'select extname from pg_extension order by extname',
    );
    expect(result.rows.map((row) => row.extname)).toEqual(
      expect.arrayContaining(['citext', 'pgcrypto', 'vector']),
    );
  });

  it('computes vector distance with pgvector', async () => {
    const result = await database.query<{ distance: number }>(
      "select '[1,2,3]'::vector <-> '[1,2,4]'::vector as distance",
    );
    expect(result.rows[0]?.distance).toBe(1);
  });

  it('runs Redis with the eviction policy BullMQ requires', async () => {
    expect(await redis.config('GET', 'maxmemory-policy')).toEqual([
      'maxmemory-policy',
      'noeviction',
    ]);
  });

  it('can reach the local mail sink', async () => {
    const status = await waitFor(async () => {
      const response = await fetch(new URL('/readyz', env.TEST_MAILPIT_URL));
      return response.ok && response.status;
    });
    expect(status).toBe(200);
  });

  it('has no route to the public internet', async () => {
    await expect(
      fetch('https://api.anthropic.com/', { signal: AbortSignal.timeout(3_000) }),
    ).rejects.toThrow();
  });
});
