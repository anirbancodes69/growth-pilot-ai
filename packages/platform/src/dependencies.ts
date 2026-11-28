import type { Logger } from '@growthpilot/shared';
import { Redis } from 'ioredis';
import pg from 'pg';

import type { HealthCheck } from './health.js';

export interface Dependency extends HealthCheck {
  close(): Promise<void>;
}

export function postgresDependency(connectionString: string, logger: Logger): Dependency {
  const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 2_000 });
  // Idle clients emit errors when the server restarts; the pool reconnects on next use.
  pool.on('error', (error) => {
    logger.warn({ err: error }, 'postgres connection error');
  });
  return {
    name: 'postgres',
    async check() {
      await pool.query('select 1');
    },
    async close() {
      await pool.end();
    },
  };
}

export function redisDependency(url: string, logger: Logger): Dependency {
  const redis = new Redis(url, {
    connectTimeout: 2_000,
    maxRetriesPerRequest: 1,
  });
  redis.on('error', (error: Error) => {
    logger.warn({ err: error }, 'redis connection error');
  });
  return {
    name: 'redis',
    async check() {
      await redis.ping();
    },
    close() {
      redis.disconnect();
      return Promise.resolve();
    },
  };
}
