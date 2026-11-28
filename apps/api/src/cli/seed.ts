// `make seed`: development data. Refuses to run in production.
import { loadEnv, postgresUrl, baseEnvSchema } from '@growthpilot/config/env';
import { emailSchema, PASSWORD_MIN_LENGTH } from '@growthpilot/contracts';
import { createDatabase } from '@growthpilot/db';
import { createLogger } from '@growthpilot/shared';
import { z } from 'zod';

import { seedDevelopment } from '../seed.js';

const env = loadEnv(
  baseEnvSchema.extend({
    DATABASE_URL: postgresUrl,
    SEED_EMAIL: emailSchema.default('owner@growthpilot.test'),
    SEED_PASSWORD: z.string().min(PASSWORD_MIN_LENGTH).default('growthpilot-local-dev'),
  }),
);
const logger = createLogger({ service: 'seed', env: env.NODE_ENV, version: env.APP_VERSION });

if (env.NODE_ENV === 'production') {
  logger.fatal('refusing to seed a production environment');
  process.exitCode = 1;
} else {
  const database = createDatabase({ connectionString: env.DATABASE_URL, maxConnections: 1 });
  try {
    const result = await seedDevelopment(database, {
      email: env.SEED_EMAIL,
      password: env.SEED_PASSWORD,
      tenantName: 'GrowthPilot Dev',
    });
    // The password is deliberately not logged; see .env.example.
    logger.info({ ...result, email: env.SEED_EMAIL }, 'development data ready');
  } finally {
    await database.close();
  }
}
