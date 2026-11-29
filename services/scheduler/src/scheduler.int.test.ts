// GP-1.18 acceptance: only one active scheduler among replicas.
import { AGENTS } from '@growthpilot/agents';
import { createDatabase, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { seedTenant } from '@growthpilot/db/fixtures';
import { createLogger, uuidv7 } from '@growthpilot/shared';
import { testStackEnv, waitFor } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { startScheduler, type Scheduler } from './scheduler.js';

const env = testStackEnv();
const logger = createLogger({ service: 'scheduler', env: 'test', version: '0', level: 'silent' });

let testDatabase: TestDatabase;
let database: Database;
let discovery: Database;
let admin: pg.Client;
const running: Scheduler[] = [];

beforeAll(async () => {
  testDatabase = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
  database = createDatabase({ connectionString: testDatabase.workerUrl });
  discovery = createDatabase({ connectionString: testDatabase.systemUrl });
  admin = new pg.Client({ connectionString: testDatabase.adminUrl });
  await admin.connect();
});

afterEach(async () => {
  await Promise.all(running.splice(0).map((scheduler) => scheduler.stop()));
});

afterAll(async () => {
  await admin.end();
  await database.close();
  await discovery.close();
  await testDatabase.drop();
});

async function start(): Promise<Scheduler> {
  const scheduler = await startScheduler({
    database,
    discovery,
    discoveryUrl: testDatabase.systemUrl,
    redisUrl: env.TEST_REDIS_URL,
    agents: AGENTS,
    logger,
    intervals: { relayMs: 50, electionMs: 50, schedulesMs: 50, reconcileMs: 100 },
    staleMs: 60_000,
    leaseGraceMs: 60_000,
    executionStepDays: 90,
    queuePrefix: `sched:${uuidv7()}`,
  });
  running.push(scheduler);
  return scheduler;
}

const leaders = () => running.filter((scheduler) => scheduler.isLeader());
const oneLeader = () => waitFor(() => Promise.resolve(leaders().length === 1 && leaders()[0]));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('scheduler', () => {
  it('has exactly one leader, replaced when it stops', async () => {
    await start();
    await start();
    const first = await oneLeader();
    await pause(300);
    expect(leaders()).toEqual([first]);

    await first.stop();
    running.splice(running.indexOf(first), 1);
    const second = await oneLeader();
    expect(second).not.toBe(first);
  });

  it('elects again when the leader’s database connection is lost', async () => {
    await start();
    await start();
    await oneLeader();
    const holder = await admin.query(
      `select pg_terminate_backend(pid) from pg_locks
        where locktype = 'advisory' and granted
          and database = (select oid from pg_database where datname = current_database())`,
    );
    expect(holder.rowCount).toBe(1);
    await pause(300);
    await oneLeader();
    await pause(300);
    expect(leaders()).toHaveLength(1);
  });

  it('runs due work and publishes events', async () => {
    const { tenantId } = await seedTenant(admin);
    await admin.query(
      `insert into schedules (id, tenant_id, cron, timezone, target_kind, target_input, next_run_at)
       values ($1, $2, '0 9 * * *', 'UTC', 'task', $3, now())`,
      [
        uuidv7(),
        tenantId,
        JSON.stringify({ agentKey: 'system_diagnostic', input: { message: 'm' } }),
      ],
    );
    await start();
    await waitFor(async () => {
      const result = await admin.query(
        `select (select count(*)::int from events where published_at is null) as unpublished,
                (select count(*)::int from tasks
                  where created_by_id = 'scheduler' and status = 'QUEUED') as queued`,
      );
      const row = result.rows[0] as { unpublished: number; queued: number };
      return row.unpublished === 0 && row.queued === 1;
    });
  });
});
