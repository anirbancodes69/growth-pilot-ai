// ADR-0020: the only role that sees across tenants sees identifiers only.
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from './testing.js';
import { SYSTEM_ACCESS, tenantTables } from './testing-catalog.js';
import { seedTenant, type SeededTenant } from './testing-fixtures.js';

const DENIED = '42501';

describe('growthpilot_system', () => {
  let database: TestDatabase;
  let admin: pg.Client;
  let system: pg.Client;
  let worker: pg.Client;
  let tenants: SeededTenant[];

  beforeAll(async () => {
    database = await createTestDatabase(testStackEnv().TEST_DATABASE_ADMIN_URL);
    admin = new pg.Client({ connectionString: database.adminUrl });
    system = new pg.Client({ connectionString: database.systemUrl });
    worker = new pg.Client({ connectionString: database.workerUrl });
    await Promise.all([admin.connect(), system.connect(), worker.connect()]);
    tenants = [await seedTenant(admin), await seedTenant(admin)];
  });

  afterAll(async () => {
    await Promise.all([admin.end(), system.end(), worker.end()]);
    await database.drop();
  });

  const attempt = async (client: pg.Client, statement: string) => {
    await client.query('begin');
    try {
      return (await client.query(statement)).rowCount;
    } catch (error) {
      return (error as { code?: string }).code;
    } finally {
      await client.query('rollback');
    }
  };

  it('has privileges on no tenant table outside the documented list', async () => {
    const granted = await admin.query<{ name: string }>(
      `select distinct table_name as name from (
         select table_name from information_schema.column_privileges where grantee = 'growthpilot_system'
         union select table_name from information_schema.role_table_grants where grantee = 'growthpilot_system'
       ) grants where table_name in (select tablename from pg_tables where schemaname = 'public')`,
    );
    const tenantNames = new Set((await tenantTables(admin)).map((table) => table.name));
    const unexpected = granted.rows
      .map((row) => row.name)
      .filter((name) => tenantNames.has(name) && !(name in SYSTEM_ACCESS));
    expect(unexpected).toEqual([]);
  });

  it('finds unpublished events of every tenant', async () => {
    const found = await system.query<{ tenant_id: string }>(
      'select tenant_id from events where published_at is null',
    );
    expect(found.rows.map((row) => row.tenant_id).sort()).toEqual(
      tenants.map((tenant) => tenant.tenantId).sort(),
    );
  });

  it('does not widen what the worker role sees', async () => {
    expect((await worker.query('select id from events')).rows).toEqual([]);
  });

  it.each([
    'select payload from events',
    'select * from events',
    'update events set published_at = now()',
    'delete from events',
    'select id from tenants',
    'select input from tasks',
    'select output from tasks',
    "update tasks set status = 'CANCELLED'",
    'select action_payload from approvals',
    'select target_input from schedules',
    'select content from execution_steps',
    'select response from idempotency_keys',
    'delete from tasks',
    'delete from sessions',
    'select * from sessions',
    'select * from users',
    'select * from audit_logs',
    'set role growthpilot_worker',
    'create table sneaky (i int)',
  ])('cannot: %s', async (statement) => {
    expect(await attempt(system, statement)).toBe(DENIED);
  });

  it('can purge only what is past its retention period', async () => {
    const [tenant] = tenants;
    await admin.query(
      `insert into idempotency_keys (tenant_id, key, request_hash, expires_at)
       values ($1, 'old', 'h', now() - interval '1 minute')`,
      [tenant?.tenantId],
    );
    expect(await attempt(system, 'delete from idempotency_keys')).toBe(1);
    expect(await attempt(system, 'delete from execution_steps')).toBe(0);
    await admin.query(
      `update execution_steps set created_at = now() - interval '31 days' where tenant_id = $1`,
      [tenant?.tenantId],
    );
    expect(await attempt(system, 'delete from execution_steps')).toBe(1);
  });

  it('removes only sessions that have been dead for a week', async () => {
    const userId = tenants[0]?.userId;
    const session = (token: string, expires: string, revoked = 'null') =>
      admin.query(
        `insert into sessions (id, user_id, token_hash, expires_at, idle_expires_at, revoked_at)
         values (gen_random_uuid(), $1, $2, ${expires}, ${expires}, ${revoked})`,
        [userId, token],
      );
    await session('live', "now() + interval '1 day'");
    await session('recent', "now() - interval '1 day'");
    await session('expired', "now() - interval '8 days'");
    await session('revoked', "now() + interval '1 day'", "now() - interval '8 days'");

    const purged = await system.query<{ count: string }>(
      'select app.purge_dead_sessions() as count',
    );
    expect(purged.rows[0]?.count).toBe('2');
    const left = await admin.query<{ token_hash: string }>(
      'select token_hash from sessions where user_id = $1 order by token_hash',
      [userId],
    );
    expect(left.rows.map((row) => row.token_hash)).toEqual(['live', 'recent']);
    await expect(worker.query('select app.purge_dead_sessions()')).rejects.toMatchObject({
      code: DENIED,
    });
  });

  it('is not an over-privileged role', async () => {
    const result = await admin.query<Record<string, boolean>>(
      `select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles
        where rolname = 'growthpilot_system'`,
    );
    expect(Object.values(result.rows[0] ?? {})).toEqual([false, false, false, false]);
  });
});
