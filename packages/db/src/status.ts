import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import pg from 'pg';
import { z } from 'zod';

import { MIGRATIONS_FOLDER } from './migrate.js';

const journalSchema = z.object({
  entries: z.array(z.object({ tag: z.string(), when: z.number() })).min(1),
});

/** The newest migration this build of the application expects. */
export function expectedMigration(folder: string = MIGRATIONS_FOLDER) {
  const text = readFileSync(join(folder, 'meta', '_journal.json'), 'utf8');
  const { entries } = journalSchema.parse(JSON.parse(text));
  return entries.reduce((latest, entry) => (entry.when > latest.when ? entry : latest));
}

/**
 * Readiness check: the database has at least the migrations this build needs.
 * A database that is ahead is accepted, because migrations are backward
 * compatible with the previously deployed version.
 */
export function migrationsCheck(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 2_000 });
  // The next check reconnects; failures surface through check().
  pool.on('error', () => undefined);
  const expected = expectedMigration();
  return {
    name: 'migrations',
    async check(): Promise<void> {
      const result = await pool.query<{ latest: string | null }>(
        'select max(created_at) as latest from drizzle.__drizzle_migrations',
      );
      const latest = Number(result.rows[0]?.latest ?? 0);
      if (latest < expected.when) {
        throw new Error(`database is missing migrations up to ${expected.tag}`);
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}
