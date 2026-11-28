import { EnvValidationError, loadEnv } from '@growthpilot/config/env';
import { migrationsCheck } from '@growthpilot/db';
import { createLogger } from '@growthpilot/shared';
import { z } from 'zod';

import { postgresDependency, redisDependency } from './dependencies.js';
import { serviceEnvSchema } from './env.js';
import { startHeartbeat } from './heartbeat.js';
import { registerShutdown } from './shutdown.js';

export const workerEnvSchema = serviceEnvSchema.extend({
  HEARTBEAT_FILE: z.string().default('/tmp/heartbeat'),
});

/**
 * Boots a background process: validates configuration, connects to its
 * dependencies, publishes a heartbeat and shuts down cleanly. Job processing is
 * added by later tasks (GP-1.16 agent runtime, GP-1.18 scheduler).
 */
export async function startWorker(service: string): Promise<void> {
  const env = loadOrExit(service);
  const logger = createLogger({
    service,
    env: env.NODE_ENV,
    version: env.APP_VERSION,
    level: env.LOG_LEVEL,
  });
  const dependencies = [
    postgresDependency(env.DATABASE_URL, logger),
    redisDependency(env.REDIS_URL, logger),
    migrationsCheck(env.DATABASE_URL),
  ];
  const heartbeat = startHeartbeat({ file: env.HEARTBEAT_FILE, checks: dependencies, logger });
  registerShutdown({
    logger,
    tasks: [
      () => {
        heartbeat.stop();
      },
      ...dependencies.map((dependency) => () => dependency.close()),
    ],
  });
  const healthy = await heartbeat.beat();
  logger.info({ dependenciesHealthy: healthy }, `${service} started`);
}

function loadOrExit(service: string) {
  try {
    return loadEnv(workerEnvSchema);
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    process.stderr.write(`${service}: ${error.message}\n`);
    process.exit(1);
  }
}
