// One-off job: `make migrate`, and the `migrate` Compose service before apps start.
import { createLogger } from '@growthpilot/shared';

import { bootstrapDatabase } from '../bootstrap.js';
import { runMigrations } from '../migrate.js';
import { expectedMigration } from '../status.js';
import { loadMigrateEnv } from './env.js';

const logger = createLogger({
  service: 'migrate',
  env: process.env['NODE_ENV'] ?? 'development',
  version: process.env['APP_VERSION'] ?? '0.0.0-dev',
});

try {
  const env = loadMigrateEnv();
  if (env.bootstrap) {
    await bootstrapDatabase(env.bootstrap);
    logger.info('roles and extensions ready');
  }
  await runMigrations(env.DATABASE_OWNER_URL);
  logger.info({ latest: expectedMigration().tag }, 'migrations applied');
} catch (error) {
  logger.fatal({ err: error }, 'migration failed');
  process.exitCode = 1;
}
