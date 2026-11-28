// Invariants the database enforces regardless of application bugs (GP-1.11).
import { uuidv7 } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from './testing.js';
import { seedTenant, type SeededTenant } from './testing-fixtures.js';

const env = testStackEnv();
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const CHECK = '23514';
const NOT_NULL = '23502';
const DENIED = '42501';

let database: TestDatabase;
let admin: pg.Client;
let app: pg.Client;
let a: SeededTenant;
let b: SeededTenant;

beforeAll(async () => {
  database = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
  admin = new pg.Client({ connectionString: database.adminUrl });
  app = new pg.Client({ connectionString: database.appUrl });
  await admin.connect();
  await app.connect();
  a = await seedTenant(admin);
  b = await seedTenant(admin);
});

afterAll(async () => {
  await app.end();
  await admin.end();
  await database.drop();
});

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'accepted',
    (error: unknown) => (error as { code?: string }).code,
  );

interface TaskRow {
  tenant: SeededTenant;
  dedupeKey?: string;
  status?: string;
  parent?: string | null;
  root?: string;
  depth?: number;
  workflowRunId?: string;
  agentVersionId?: string | null;
  lease?: boolean;
}

function insertTask(row: TaskRow) {
  const id = uuidv7();
  return admin.query(
    `insert into tasks (id, tenant_id, workflow_run_id, agent_key, agent_version_id, status, input,
       dedupe_key, parent_task_id, root_task_id, depth, max_attempts, created_by_kind,
       lease_owner, lease_expires_at)
     values ($1, $2, $3, $4, $5, $6, '{}', $7, $8, $9, $10, 3, 'system', $11, $12)`,
    [
      id,
      row.tenant.tenantId,
      row.workflowRunId ?? null,
      row.tenant.agentKey,
      row.agentVersionId ?? null,
      row.status ?? 'PENDING',
      row.dedupeKey ?? null,
      row.parent ?? null,
      row.root ?? id,
      row.depth ?? 0,
      row.lease ? 'worker-1' : null,
      row.lease ? new Date(Date.now() + 60_000) : null,
    ],
  );
}

describe('tasks', () => {
  it('allows one task per dedupe key within a tenant', async () => {
    await insertTask({ tenant: a, dedupeKey: 'audit:company-1' });
    expect(await codeOf(insertTask({ tenant: a, dedupeKey: 'audit:company-1' }))).toBe(UNIQUE);
    expect(await codeOf(insertTask({ tenant: b, dedupeKey: 'audit:company-1' }))).toBe('accepted');
    // No dedupe key means no restriction.
    await insertTask({ tenant: a });
    expect(await codeOf(insertTask({ tenant: a }))).toBe('accepted');
  });

  it('cannot be RUNNING without a lease', async () => {
    expect(await codeOf(insertTask({ tenant: a, status: 'RUNNING' }))).toBe(CHECK);
    expect(await codeOf(insertTask({ tenant: a, status: 'RUNNING', lease: true }))).toBe(
      'accepted',
    );
  });

  it('cannot wait for a retry without a time', async () => {
    expect(await codeOf(insertTask({ tenant: a, status: 'RETRY_SCHEDULED' }))).toBe(CHECK);
  });

  it('accepts only known statuses', async () => {
    expect(await codeOf(insertTask({ tenant: a, status: 'DONE' }))).toBe(CHECK);
  });

  it.each([
    ['a root with a depth', { depth: 1 }],
    ['a root pointing at another root', { root: 'fixture' }],
    ['a child at depth 0', { parent: 'fixture', root: 'fixture', depth: 0 }],
  ])('rejects %s', async (_label, shape) => {
    const row = Object.fromEntries(
      Object.entries(shape).map(([key, value]) => [key, value === 'fixture' ? a.taskId : value]),
    );
    expect(await codeOf(insertTask({ tenant: a, ...row }))).toBe(CHECK);
  });

  it('accepts a child of a task in the same tenant', async () => {
    expect(
      await codeOf(insertTask({ tenant: a, parent: a.taskId, root: a.taskId, depth: 1 })),
    ).toBe('accepted');
  });

  it.each([
    ['parent', () => ({ parent: b.taskId, root: b.taskId, depth: 1 })],
    ['workflow run', () => ({ workflowRunId: b.workflowRunId })],
  ])('cannot reference another tenant’s %s, even as an administrator', async (_label, row) => {
    expect(await codeOf(insertTask({ tenant: a, ...row() }))).toBe(FOREIGN_KEY);
  });

  it('cannot use another agent’s version', async () => {
    expect(await codeOf(insertTask({ tenant: a, agentVersionId: b.agentVersionId }))).toBe(
      FOREIGN_KEY,
    );
  });
});

describe('executions', () => {
  const insertExecution = (attempt: number, status: string, finished = status !== 'RUNNING') =>
    admin.query(
      `insert into agent_executions (id, tenant_id, task_id, attempt, agent_version_id, model_config,
         status, finished_at)
       values ($1, $2, $3, $4, $5, '{}', $6, $7)`,
      [
        uuidv7(),
        a.tenantId,
        a.taskId,
        attempt,
        a.agentVersionId,
        status,
        finished ? new Date() : null,
      ],
    );

  it('numbers each attempt once', async () => {
    expect(await codeOf(insertExecution(1, 'FAILED'))).toBe(UNIQUE);
  });

  it('allows only one running attempt per task', async () => {
    // The fixture's first attempt is still running.
    expect(await codeOf(insertExecution(2, 'RUNNING'))).toBe(UNIQUE);
    expect(await codeOf(insertExecution(3, 'FAILED'))).toBe('accepted');
  });

  it('cannot be running and finished', async () => {
    expect(await codeOf(insertExecution(4, 'RUNNING', true))).toBe(CHECK);
  });
});

describe('policy and approvals', () => {
  const insertToolCall = (decision: string | null, key = uuidv7()) =>
    admin.query(
      `insert into tool_calls (id, tenant_id, execution_id, step_no, call_id, tool_key, action_class,
         input, status, idempotency_key, policy_decision_id)
       values ($1, $2, $3, 1, 'c', 't.read', 'INTERNAL_READ', '{}', 'STARTED', $4, $5)`,
      [uuidv7(), a.tenantId, a.executionId, key, decision],
    );

  it('records no tool call without a policy decision of the same tenant (SEC-AC-4)', async () => {
    expect(await codeOf(insertToolCall(null))).toBe(NOT_NULL);
    expect(await codeOf(insertToolCall(b.policyDecisionId))).toBe(FOREIGN_KEY);
    expect(await codeOf(insertToolCall(a.policyDecisionId))).toBe('accepted');
  });

  it('uses each idempotency key once', async () => {
    expect(await codeOf(insertToolCall(a.policyDecisionId, 'fixture-key'))).toBe(UNIQUE);
  });

  const insertApproval = (status: string, resolved: boolean) =>
    admin.query(
      `insert into approvals (id, tenant_id, task_id, tool_call_id, policy_decision_id, action_class,
         action_payload, payload_hash, status, resolved_at, expires_at)
       values ($1, $2, $3, $4, $5, 'FINANCIAL', '{}', 'h', $6, $7, now() + interval '1 day')`,
      [
        uuidv7(),
        a.tenantId,
        a.taskId,
        a.toolCallId,
        a.policyDecisionId,
        status,
        resolved ? new Date() : null,
      ],
    );

  it('keeps at most one pending approval per tool call', async () => {
    expect(await codeOf(insertApproval('PENDING', false))).toBe(UNIQUE);
  });

  it('records when an approval was resolved, and only then', async () => {
    expect(await codeOf(insertApproval('APPROVED', false))).toBe(CHECK);
    expect(await codeOf(insertApproval('PENDING', true))).toBe(CHECK);
    expect(await codeOf(insertApproval('REJECTED', true))).toBe('accepted');
  });
});

describe('agent configuration', () => {
  it('can pin only a version that exists for that agent', async () => {
    const pin = (version: string) =>
      admin.query(
        'update tenant_agent_configs set pinned_version = $1 where tenant_id = $2 and agent_key = $3',
        [version, a.tenantId, a.agentKey],
      );
    expect(await codeOf(pin('9.9.9'))).toBe(FOREIGN_KEY);
    expect(await codeOf(pin('1.0.0'))).toBe('accepted');
  });
});

describe('what the application role may not rewrite', () => {
  const asTenant = async (statement: string) => {
    await app.query('begin');
    try {
      await app.query("select set_config('app.tenant_id', $1, true)", [a.tenantId]);
      return await codeOf(app.query(statement));
    } finally {
      await app.query('rollback');
    }
  };

  it.each([
    'update agent_versions set config = \'{"x":1}\'',
    'delete from agent_versions',
    'delete from agents',
    "update policy_decisions set decision = 'ALLOW'",
    'delete from policy_decisions',
    'update usage_records set cost_micros = 0',
    'delete from usage_records',
    "update execution_steps set content = '{}'",
    'delete from workflow_runs',
    'delete from tasks',
    'delete from agent_executions',
    'delete from tool_calls',
    'delete from approvals',
    "update events set payload = '{}'",
    'update events set published_at = now(), occurred_at = now()',
    'delete from events',
  ])('%s', async (statement) => {
    expect(await asTenant(statement)).toBe(DENIED);
  });

  it.each([
    'update approvals set action_payload = \'{"to":"someone else"}\'',
    "update approvals set payload_hash = 'other'",
    "update approvals set action_class = 'INTERNAL_READ'",
    'update tool_calls set input = \'{"x":1}\'',
    "update tool_calls set idempotency_key = 'again'",
    'update tool_calls set policy_decision_id = policy_decision_id',
  ])('%s', async (statement) => {
    expect(await asTenant(statement)).toBe(DENIED);
  });

  it('may resolve an approval and record a tool outcome', async () => {
    expect(await asTenant("update approvals set status = 'CANCELLED', resolved_at = now()")).toBe(
      'accepted',
    );
    expect(
      await asTenant("update tool_calls set status = 'FAILED', output = '{}', updated_at = now()"),
    ).toBe('accepted');
  });

  it('may mark an event published', async () => {
    expect(await asTenant('update events set published_at = now()')).toBe('accepted');
  });

  it('may update task state', async () => {
    expect(await asTenant("update tasks set status = 'CANCELLED'")).toBe('accepted');
  });
});

describe('what the read-only role may not see', () => {
  let readonly: pg.Client;

  beforeAll(async () => {
    readonly = new pg.Client({ connectionString: database.readonlyUrl });
    await readonly.connect();
  });

  afterAll(async () => {
    await readonly.end();
  });

  it.each(['select password_hash from users', 'select token_hash from sessions'])(
    '%s',
    async (statement) => {
      expect(await codeOf(readonly.query(statement))).toBe(DENIED);
    },
  );

  it('can still read tenant data under row-level security', async () => {
    expect(await codeOf(readonly.query('select * from tasks'))).toBe('accepted');
  });
});

describe('tenant deletion', () => {
  it('removes every row of that tenant and nothing else', async () => {
    const doomed = await seedTenant(admin);
    await admin.query('delete from tenants where id = $1', [doomed.tenantId]);
    const remaining = await admin.query<{ doomed: string; kept: string }>(
      `select (select count(*) from tasks where tenant_id = $1) as doomed,
              (select count(*) from tasks where tenant_id = $2) as kept`,
      [doomed.tenantId, b.tenantId],
    );
    expect(Number(remaining.rows[0]?.doomed)).toBe(0);
    expect(Number(remaining.rows[0]?.kept)).toBeGreaterThan(0);
  });
});

describe('required indexes', () => {
  it('exist', async () => {
    const result = await admin.query<{ indexname: string }>(
      "select indexname from pg_indexes where schemaname = 'public'",
    );
    expect(result.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'ix_tasks_status_next_attempt',
        'ix_tasks_expired_lease',
        'ix_tasks_tenant_run',
        'ix_tasks_tenant_agent_status',
        'uq_tasks_dedupe',
        'uq_agent_executions_attempt',
        'uq_execution_steps_number',
        'uq_tool_calls_idempotency',
        'ix_approvals_tenant_status',
        'ix_events_unpublished',
        'ix_events_tenant_correlation',
        'ix_events_tenant_type_occurred',
        'pk_event_consumptions',
        'ix_usage_records_tenant_occurred',
        'ix_usage_records_tenant_agent_occurred',
        'ix_schedules_due',
      ]),
    );
  });

  it('keep the outbox index limited to unpublished events', async () => {
    const plan = await admin.query<{ indexdef: string }>(
      "select indexdef from pg_indexes where indexname = 'ix_events_unpublished'",
    );
    expect(plan.rows[0]?.indexdef).toContain('WHERE (published_at IS NULL)');
  });
});
