// Test support (not part of production builds): throwaway databases on the test cluster.
import { randomBytes } from 'node:crypto';

import pg from 'pg';

import { bootstrapDatabase } from './bootstrap.js';
import { runMigrations } from './migrate.js';
import { DATABASE_ROLES } from './roles.js';

const TEST_ROLE_PASSWORD = 'growthpilot_test_role_only';

export interface TestDatabase {
  readonly adminUrl: string;
  readonly ownerUrl: string;
  readonly appUrl: string;
  readonly workerUrl: string;
  readonly systemUrl: string;
  readonly readonlyUrl: string;
  drop(): Promise<void>;
}

/** Creates an isolated, bootstrapped database; migrated unless `migrate` is false. */
export async function createTestDatabase(
  clusterAdminUrl: string,
  { migrate = true }: { migrate?: boolean } = {},
): Promise<TestDatabase> {
  const name = `gp_test_${randomBytes(6).toString('hex')}`;
  const adminQuery = async (statement: string) => {
    const client = new pg.Client({ connectionString: clusterAdminUrl });
    await client.connect();
    try {
      await client.query(statement);
    } finally {
      await client.end();
    }
  };
  await adminQuery(`create database ${name}`);

  const urlFor = (user?: string) => {
    const url = new URL(clusterAdminUrl);
    url.pathname = `/${name}`;
    if (user) {
      url.username = user;
      url.password = TEST_ROLE_PASSWORD;
    }
    return url.toString();
  };
  const database: TestDatabase = {
    adminUrl: urlFor(),
    ownerUrl: urlFor(DATABASE_ROLES.owner),
    appUrl: urlFor(DATABASE_ROLES.app),
    workerUrl: urlFor(DATABASE_ROLES.worker),
    systemUrl: urlFor(DATABASE_ROLES.system),
    readonlyUrl: urlFor(DATABASE_ROLES.readonly),
    drop: () => adminQuery(`drop database ${name} with (force)`),
  };

  await bootstrapDatabase({
    adminUrl: database.adminUrl,
    passwords: {
      owner: TEST_ROLE_PASSWORD,
      app: TEST_ROLE_PASSWORD,
      worker: TEST_ROLE_PASSWORD,
      system: TEST_ROLE_PASSWORD,
      readonly: TEST_ROLE_PASSWORD,
    },
  });
  if (migrate) await runMigrations(database.ownerUrl);
  return database;
}
