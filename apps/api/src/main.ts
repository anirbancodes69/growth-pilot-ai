import { EnvValidationError, loadEnv } from '@growthpilot/config/env';
import { AGENTS } from '@growthpilot/agents';
import { activeTraceIds, createTaskQueue, syncAgentDefinitions } from '@growthpilot/control-plane';
import { createDatabase, migrationsCheck } from '@growthpilot/db';
import {
  postgresDependency,
  redisDependency,
  registerShutdown,
  startTracing,
} from '@growthpilot/platform';
import { createLogger } from '@growthpilot/shared';
import { Redis } from 'ioredis';

import { createApp } from './create-app.js';
import {
  apiEnvSchema,
  authSettings,
  diagnosticAgentsEnabled,
  pipelineImportEnabled,
} from './env.js';

function loadOrExit() {
  try {
    return loadEnv(apiEnvSchema);
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    process.stderr.write(`api: ${error.message}\n`);
    process.exit(1);
  }
}

const env = loadOrExit();
const logger = createLogger({
  service: 'api',
  env: env.NODE_ENV,
  version: env.APP_VERSION,
  level: env.LOG_LEVEL,
  traceContext: activeTraceIds,
});
const tracing = startTracing({
  service: 'api',
  version: env.APP_VERSION,
  environment: env.NODE_ENV,
  endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
});
const dependencies = [
  postgresDependency(env.DATABASE_URL, logger),
  redisDependency(env.REDIS_URL, logger),
  migrationsCheck(env.DATABASE_URL),
];
const database = createDatabase({
  connectionString: env.DATABASE_URL,
  onError: (error) => {
    logger.warn({ err: error }, 'database connection error');
  },
});
// Fail quickly instead of queueing requests while Redis is unavailable.
const redis = new Redis(env.REDIS_URL, { connectTimeout: 2_000, maxRetriesPerRequest: 1 });
redis.on('error', (error: Error) => {
  logger.warn({ err: error }, 'redis connection error');
});

await syncAgentDefinitions(database, AGENTS);

const taskQueue = createTaskQueue({ connection: redis, logger });
const app = await createApp(
  {
    logger,
    healthChecks: dependencies,
    database,
    redis,
    auth: authSettings(env),
    agents: AGENTS,
    taskQueue,
    systemAgentsEnabled: diagnosticAgentsEnabled(env),
    pipelineImportEnabled: pipelineImportEnabled(env),
  },
  { trustProxyHops: env.TRUST_PROXY_HOPS },
);
registerShutdown({
  logger,
  tasks: [
    () => app.close(),
    () => taskQueue.close(),
    () => database.close(),
    () => {
      redis.disconnect();
    },
    ...dependencies.map((dependency) => () => dependency.close()),
    () => tracing.shutdown(),
  ],
});
await app.listen(env.API_PORT, env.API_HOST);
logger.info({ port: env.API_PORT }, 'api listening');
