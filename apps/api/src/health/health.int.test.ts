import { postgresDependency, redisDependency, type Dependency } from '@growthpilot/platform';
import { createLogger } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../create-app.js';
import { unusedInfrastructure } from '../testing/unused.js';

const env = testStackEnv();
const logger = createLogger({ service: 'api', env: 'test', version: '0', level: 'silent' });

async function readiness(dependencies: Dependency[]) {
  const app = await createApp({ ...unusedInfrastructure(), logger, healthChecks: dependencies });
  await app.init();
  try {
    return await request(app.getHttpServer()).get('/health/ready');
  } finally {
    await app.close();
    await Promise.all(dependencies.map((dependency) => dependency.close()));
  }
}

describe('readiness against real dependencies', () => {
  it('is ok with PostgreSQL and Redis available', async () => {
    const response = await readiness([
      postgresDependency(env.TEST_DATABASE_ADMIN_URL, logger),
      redisDependency(env.TEST_REDIS_URL, logger),
    ]);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', checks: { postgres: 'ok', redis: 'ok' } });
  });

  it('reports each unreachable dependency', async () => {
    const response = await readiness([
      postgresDependency('postgres://nobody:x@postgres-test:1/none', logger),
      redisDependency('redis://redis-test:1', logger),
    ]);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: 'error',
      checks: { postgres: 'error', redis: 'error' },
    });
  });
});
