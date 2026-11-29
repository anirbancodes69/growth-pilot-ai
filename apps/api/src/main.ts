import { EnvValidationError, loadEnv } from '@growthpilot/config/env';
import { AGENTS } from '@growthpilot/agents';
import { createTaskQueue, syncAgentDefinitions } from '@growthpilot/control-plane';
import { createDatabase, migrationsCheck } from '@growthpilot/db';
import { postgresDependency, redisDependency, registerShutdown } from '@growthpilot/platform';
import { createLogger } from '@growthpilot/shared';
import { Redis } from 'ioredis';

import { createApp } from './create-app.js';
import { apiEnvSchema, authSettings } from './env.js';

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
  ],
});
await app.listen(env.API_PORT, env.API_HOST);
logger.info({ port: env.API_PORT }, 'api listening');
