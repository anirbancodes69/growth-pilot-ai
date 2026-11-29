// SR-01: the processes that run agents get only what running tasks needs.
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from './testing.js';
import { seedTenant, type SeededTenant } from './testing-fixtures.js';

const DENIED = '42501';

describe('growthpilot_worker', () => {
  let database: TestDatabase;
  let admin: pg.Client;
  let worker: pg.Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    database = await createTestDatabase(testStackEnv().TEST_DATABASE_ADMIN_URL);
    admin = new pg.Client({ connectionString: database.adminUrl });
    worker = new pg.Client({ connectionString: database.workerUrl });
    await admin.connect();
    await worker.connect();
    tenant = await seedTenant(admin);
  });

  afterAll(async () => {
    await worker.end();
    await admin.end();
    await database.drop();
  });

  const asTenant = async (statement: string) => {
    await worker.query('begin');
    try {
      await worker.query("select set_config('app.tenant_id', $1, true)", [tenant.tenantId]);
      const result = await worker.query(statement);
      return result.rowCount;
    } catch (error) {
      return (error as { code?: string }).code;
    } finally {
      await worker.query('rollback');
    }
  };

  it.each([
    'select * from users',
    'select * from sessions',
    'select * from memberships',
    'select * from idempotency_keys',
    "insert into users (id, email, password_hash) values (gen_random_uuid(), 'x@y.z', 'h')",
    'update approvals set resolved_by = null',
    "update approvals set decision_reason = 'because'",
    "update schedules set cron = '* * * * *'",
    "update schedules set target_input = '{}'",
    'delete from approvals',
    'update tenants set default_autonomy_level = 3',
    'update tenant_agent_configs set enabled = true',
    'update tenant_agent_configs set resumed_at = now()',
    'update tenant_agent_configs set daily_budget_micros = null',
    'delete from tenant_agent_configs',
    "update tasks set input = '{}'",
    'update tasks set tenant_id = tenant_id',
    'update workflow_runs set budget_micros = 999999999',
    "insert into workflow_runs (id, tenant_id, kind, input, budget_micros) values (gen_random_uuid(), gen_random_uuid(), 'x', '{}', 1)",
    'delete from tasks',
    "update agent_versions set config = '{}'",
    "update tool_calls set input = '{}'",
    'delete from audit_logs',
    'create table sneaky (i int)',
    'set role growthpilot_app',
  ])('cannot: %s', async (statement) => {
    expect(await asTenant(statement)).toBe(DENIED);
  });

  it.each([
    'select * from tenants',
    'select * from tasks',
    "update tasks set status = 'CANCELLED'",
    'update workflow_runs set spent_micros = 1',
    'select * from approvals',
    "update tool_calls set status = 'FAILED'",
  ])('can: %s', async (statement) => {
    expect(await asTenant(statement)).toBe(1);
  });

  const requestApproval = (status: string, resolved: string) =>
    `insert into approvals (id, tenant_id, task_id, policy_decision_id, action_class,
       action_payload, payload_hash, status, resolved_at, expires_at)
     values (gen_random_uuid(), '${tenant.tenantId}', '${tenant.taskId}',
       '${tenant.policyDecisionId}', 'FINANCIAL', '{}', 'h', '${status}', ${resolved},
       now() + interval '1 day')`;

  it('may request an approval', async () => {
    expect(await asTenant(requestApproval('PENDING', 'null'))).toBe(1);
  });

  it.each(['APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'])(
    'cannot create an approval that is already %s',
    async (status) => {
      expect(await asTenant(requestApproval(status, 'now()'))).toBe(DENIED);
    },
  );

  const audit = (actorKind: string) =>
    `insert into audit_logs (id, tenant_id, actor_kind, action)
     values (gen_random_uuid(), '${tenant.tenantId}', '${actorKind}', 'test.recorded')`;

  it.each(['agent', 'system'])('may record an audit entry as %s', async (actorKind) => {
    expect(await asTenant(audit(actorKind))).toBe(1);
  });

  it('cannot record an audit entry as a person', async () => {
    expect(await asTenant(audit('user'))).toBe(DENIED);
  });

  const newTask = (overrides: { parent?: string; createdBy?: string; status?: string }) => {
    const parent = overrides.parent ?? `'${tenant.taskId}'`;
    return `with new as (select gen_random_uuid() as id)
      insert into tasks (id, tenant_id, agent_key, input, parent_task_id, root_task_id, depth,
        max_attempts, created_by_kind, status)
      select id, '${tenant.tenantId}', '${tenant.agentKey}', '{}', ${parent},
        case when ${parent} is null then id else '${tenant.taskId}'::uuid end,
        case when ${parent} is null then 0 else 1 end, 3,
        '${overrides.createdBy ?? 'agent'}', '${overrides.status ?? 'PENDING'}' from new`;
  };

  it('may add a follow-up to an existing task', async () => {
    expect(await asTenant(newTask({}))).toBe(1);
  });

  it('may start a scheduled task', async () => {
    expect(await asTenant(newTask({ parent: 'null', createdBy: 'system' }))).toBe(1);
  });

  it.each([
    ['an agent’s task with no parent', { parent: 'null' }],
    ['a task in a person’s name', { createdBy: 'user' }],
    ['a task that has already succeeded', { status: 'SUCCEEDED' }],
  ])('cannot add %s', async (_label, overrides) => {
    expect(await asTenant(newTask(overrides))).toBe(DENIED);
  });

  const newRun = (columns: string, values: string) =>
    `insert into workflow_runs (id, tenant_id, kind, input, budget_micros${columns})
     values (gen_random_uuid(), '${tenant.tenantId}', 'x', '{}', 1${values})`;

  it('may start a new workflow run', async () => {
    expect(await asTenant(newRun('', ''))).toBe(1);
  });

  it.each([
    ['already spent from', ', spent_micros', ', 5'],
    ['already succeeded', ', status', ", 'SUCCEEDED'"],
  ])('cannot create a run that is %s', async (_label, columns, values) => {
    expect(await asTenant(newRun(columns, values))).toBe(DENIED);
  });

  it('may move a schedule on', async () => {
    expect(await asTenant('update schedules set next_run_at = now(), enabled = false')).toBe(1);
  });

  const settle = (status: string) =>
    `update approvals set status = '${status}', resolved_at = now()`;

  it.each(['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'])(
    'cannot mark an approval %s before its time has passed',
    async (status) => {
      // The row is invisible to the update, so nothing changes.
      expect(await asTenant(settle(status))).toBe(0);
    },
  );

  describe('with an approval past its time', () => {
    beforeAll(async () => {
      await admin.query(
        `update approvals set requested_at = now() - interval '8 days',
           expires_at = now() - interval '1 day' where tenant_id = $1`,
        [tenant.tenantId],
      );
    });

    it('may expire it', async () => {
      expect(await asTenant(settle('EXPIRED'))).toBe(1);
    });

    it.each(['APPROVED', 'REJECTED', 'CANCELLED'])('cannot mark it %s', async (status) => {
      expect(await asTenant(settle(status))).toBe(DENIED);
    });
  });

  it('may pause an agent, but never resume one', async () => {
    expect(await asTenant('update tenant_agent_configs set paused_at = now()')).toBe(1);
    expect(await asTenant('update tenant_agent_configs set paused_at = null')).toBe(DENIED);
  });

  const newConfig = (columns: string, values: string) =>
    `insert into tenant_agent_configs (tenant_id, agent_key${columns})
     values ('${tenant.tenantId}', 'another_agent'${values})`;

  it('may record a pause for an agent without settings', async () => {
    await admin.query(
      `insert into agents (key, type, name, description)
       values ('another_agent', 'system', 'A', 'A') on conflict do nothing`,
    );
    expect(await asTenant(newConfig(', paused_at', ', now()'))).toBe(1);
  });

  it.each([
    ['no pause', '', ''],
    ['a budget', ', paused_at, daily_budget_micros', ', now(), 5'],
    ['an autonomy level', ', paused_at, autonomy_level', ', now(), 3'],
  ])('cannot add settings with %s', async (_label, columns, values) => {
    expect(await asTenant(newConfig(columns, values))).toBe(DENIED);
  });

  it('still sees only the current tenant', async () => {
    await seedTenant(admin);
    expect(await asTenant('select * from tasks')).toBe(1);
    expect((await worker.query('select * from tasks')).rows).toEqual([]);
  });

  it('gets no access to tables added later unless granted', async () => {
    const owner = new pg.Client({ connectionString: database.ownerUrl });
    await owner.connect();
    await owner.query('create table public.later (id int)');
    await owner.end();
    expect(await asTenant('select * from later')).toBe(DENIED);
  });
});
