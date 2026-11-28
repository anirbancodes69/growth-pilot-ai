import type { INestApplication } from '@nestjs/common';
import { createLogger } from '@growthpilot/shared';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../create-app.js';
import { unusedInfrastructure } from '../testing/unused.js';

const logger = createLogger({ service: 'api', env: 'test', version: '0', level: 'silent' });

describe('health endpoints', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
  });

  async function start(databaseUp: boolean) {
    app = await createApp({
      ...unusedInfrastructure(),
      logger,
      healthChecks: [
        {
          name: 'postgres',
          check: () =>
            databaseUp ? Promise.resolve() : Promise.reject(new Error('secret detail')),
        },
      ],
    });
    await app.init();
    return request(app.getHttpServer() as Parameters<typeof request>[0]);
  }

  it('is live even when dependencies are down', async () => {
    const client = await start(false);
    await client.get('/health/live').expect(200, { status: 'ok' });
  });

  it('is ready when dependencies are healthy', async () => {
    const client = await start(true);
    await client.get('/health/ready').expect(200, { status: 'ok', checks: { postgres: 'ok' } });
  });

  it('returns 503 without error details when a dependency is down', async () => {
    const client = await start(false);
    const response = await client.get('/health/ready').expect(503);
    expect(response.body).toEqual({ status: 'error', checks: { postgres: 'error' } });
    expect(response.text).not.toContain('secret detail');
  });

  it('does not advertise the framework', async () => {
    const client = await start(true);
    const response = await client.get('/health/live');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
