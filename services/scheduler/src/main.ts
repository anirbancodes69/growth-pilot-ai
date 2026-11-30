import { AGENTS } from '@growthpilot/agents';
import { EnvValidationError, loadEnv } from '@growthpilot/config/env';
import { activeTraceIds } from '@growthpilot/control-plane';
import { createDatabase, migrationsCheck } from '@growthpilot/db';
import {
  postgresDependency,
  redisDependency,
  registerShutdown,
  startHeartbeat,
  startTracing,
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
  traceContext: activeTraceIds,
});
const tracing = startTracing({
  service: 'scheduler',
  version: env.APP_VERSION,
  environment: env.NODE_ENV,
  endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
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

const scheduler = await startScheduler({
  database,
  discovery,
  discoveryUrl: env.DATABASE_SYSTEM_URL,
  redisUrl: env.REDIS_URL,
  agents: AGENTS,
  logger,
  intervals: { relayMs: env.OUTBOX_POLL_MS },
  staleMs: env.RECONCILE_AFTER_SECONDS * 1_000,
  // The queue redelivers an interrupted job within one lease period.
  leaseGraceMs: env.RECONCILE_AFTER_SECONDS * 1_000,
  executionStepDays: env.EXECUTION_STEP_RETENTION_DAYS,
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
    () => tracing.shutdown(),
  ],
});
await beat.beat();
logger.info('scheduler started');
