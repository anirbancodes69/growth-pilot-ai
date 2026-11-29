import { EnvValidationError, loadEnv } from '@growthpilot/config/env';
import { createDatabase, migrationsCheck } from '@growthpilot/db';
import {
  postgresDependency,
  redisDependency,
  registerShutdown,
  startHeartbeat,
} from '@growthpilot/platform';
import { createLogger } from '@growthpilot/shared';

import { schedulerEnvSchema } from './env.js';
import { startScheduler } from './scheduler.js';

function loadOrExit() {
  try {
    return loadEnv(schedulerEnvSchema);
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    process.stderr.write(`scheduler: ${error.message}\n`);
    process.exit(1);
  }
}

const env = loadOrExit();
const logger = createLogger({
  service: 'scheduler',
  env: env.NODE_ENV,
  version: env.APP_VERSION,
  level: env.LOG_LEVEL,
});
const connect = (connectionString: string) =>
  createDatabase({
    connectionString,
    onError: (error) => {
      logger.warn({ err: error }, 'database connection error');
    },
  });
const database = connect(env.DATABASE_URL);
const discovery = connect(env.DATABASE_SYSTEM_URL);

const scheduler = startScheduler({
  database,
  discovery,
  redisUrl: env.REDIS_URL,
  logger,
  outboxPollMs: env.OUTBOX_POLL_MS,
  ...(env.QUEUE_PREFIX ? { queuePrefix: env.QUEUE_PREFIX } : {}),
});

const dependencies = [
  postgresDependency(env.DATABASE_URL, logger),
  { ...postgresDependency(env.DATABASE_SYSTEM_URL, logger), name: 'postgres-system' },
  redisDependency(env.REDIS_URL, logger),
  migrationsCheck(env.DATABASE_URL),
];
const beat = startHeartbeat({ file: env.HEARTBEAT_FILE, checks: dependencies, logger });
registerShutdown({
  logger,
  tasks: [
    () => {
      beat.stop();
    },
    () => scheduler.stop(),
    () => database.close(),
    () => discovery.close(),
    ...dependencies.map((dependency) => () => dependency.close()),
  ],
});
await beat.beat();
logger.info('scheduler started');
