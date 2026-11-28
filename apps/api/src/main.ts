import { EnvValidationError, loadEnv } from '@growthpilot/config/env';
import { migrationsCheck } from '@growthpilot/db';
import { postgresDependency, redisDependency, registerShutdown } from '@growthpilot/platform';
import { createLogger } from '@growthpilot/shared';

import { createApp } from './create-app.js';
import { apiEnvSchema } from './env.js';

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
const app = await createApp({ logger, healthChecks: dependencies });
registerShutdown({
  logger,
  tasks: [() => app.close(), ...dependencies.map((dependency) => () => dependency.close())],
});
await app.listen(env.API_PORT, env.API_HOST);
logger.info({ port: env.API_PORT }, 'api listening');
