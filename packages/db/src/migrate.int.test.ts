import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { bootstrapDatabase } from './bootstrap.js';
import { MIGRATIONS_FOLDER, runMigrations } from './migrate.js';
import { expectedMigration, migrationsCheck } from './status.js';
import { createTestDatabase, type TestDatabase } from './testing.js';

const env = testStackEnv();
const migrationCount = (
  JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as {
    entries: unknown[];
  }
).entries.length;

async function query<T extends pg.QueryResultRow>(url: string, text: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

describe('migrations', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL, { migrate: false });
  });

  afterAll(async () => {
    await database.drop();
  });

  const applied = () =>
    query<{ count: string }>(
      database.ownerUrl,
      'select count(*) as count from drizzle.__drizzle_migrations',
    ).then((rows) => Number(rows[0]?.count));

  it('reports a database that has not been migrated as not ready', async () => {
    const check = migrationsCheck(database.appUrl);
    await expect(check.check()).rejects.toThrow();
    await check.close();
  });

  it('applies all migrations, even when two runners start together', async () => {
    await Promise.all([runMigrations(database.ownerUrl), runMigrations(database.ownerUrl)]);
    expect(await applied()).toBe(migrationCount);
  });

  it('is idempotent', async () => {
    await runMigrations(database.ownerUrl);
    expect(await applied()).toBe(migrationCount);
  });

  it('then reports ready using the application role', async () => {
    const check = migrationsCheck(database.appUrl);
    await expect(check.check()).resolves.toBeUndefined();
    await check.close();
    expect(expectedMigration().tag.startsWith(String(migrationCount - 1).padStart(4, '0'))).toBe(
      true,
    );
  });

  it('reports a database behind the build as not ready', async () => {
    await query(
      database.ownerUrl,
      `delete from drizzle.__drizzle_migrations where created_at = ${String(expectedMigration().when)}`,
    );
    const check = migrationsCheck(database.appUrl);
    await expect(check.check()).rejects.toThrow(expectedMigration().tag);
    await check.close();
  });

  it('bootstraps idempotently and refuses an over-privileged role', async () => {
    const options = {
      adminUrl: database.adminUrl,
      passwords: {
        owner: 'growthpilot_test_role_only',
        app: 'growthpilot_test_role_only',
        worker: 'growthpilot_test_role_only',
        system: 'growthpilot_test_role_only',
        readonly: 'growthpilot_test_role_only',
      },
    };
    await expect(bootstrapDatabase(options)).resolves.toBeUndefined();
    await query(database.adminUrl, 'alter role growthpilot_app bypassrls');
    try {
      await expect(bootstrapDatabase(options)).rejects.toThrow(
        /growthpilot_app is over-privileged/,
      );
    } finally {
      await query(database.adminUrl, 'alter role growthpilot_app nobypassrls');
    }
  });
});
