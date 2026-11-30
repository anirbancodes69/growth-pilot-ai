// The scheduler's work, run with the roles the scheduler really uses.
import { toolName } from '@growthpilot/agent-sdk';
import { simulatePaymentTool, systemDiagnosticAgent } from '@growthpilot/agents';
import { createDatabase, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { seedTenant } from '@growthpilot/db/fixtures';
import { createLogger, uuidv7, ValidationError } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { EventJob, EventQueue } from './event-queue.js';
import { claimTask, recordStep } from './execution.js';
import {
  expireApprovals,
  purgeExpired,
  reapExpiredLeases,
  reconcileEvents,
  reconcileTasks,
  type Maintenance,
} from './maintenance.js';
import type { EnqueueRequest, TaskQueue } from './queue.js';
import { syncAgentDefinitions } from './registry.js';
import { nextRun, runDueSchedules } from './schedules.js';
import { TaskService } from './task-service.js';
import { ToolGateway } from './tool-gateway.js';

const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });
const agent = systemDiagnosticAgent;
const actor = { kind: 'system', id: 'test' } as const;
const STALE = { staleMs: 60_000 };

let testDatabase: TestDatabase;
let appDatabase: Database;
let workerDatabase: Database;
let systemDatabase: Database;
let admin: pg.Client;
let tenantId: string;
let enqueued: EnqueueRequest[];
let queueDown: boolean;
let service: TaskService;
let schedulerService: TaskService;
let maintenance: Maintenance;

const queue: TaskQueue = {
  enqueue: (request) => {
    if (queueDown) return Promise.reject(new Error('queue down'));
    enqueued.push(request);
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};

beforeAll(async () => {
  testDatabase = await createTestDatabase(testStackEnv().TEST_DATABASE_ADMIN_URL);
  appDatabase = createDatabase({ connectionString: testDatabase.appUrl });
  workerDatabase = createDatabase({ connectionString: testDatabase.workerUrl });
  systemDatabase = createDatabase({ connectionString: testDatabase.systemUrl });
  admin = new pg.Client({ connectionString: testDatabase.adminUrl });
  await admin.connect();
  await syncAgentDefinitions(appDatabase, [agent]);
});

afterAll(async () => {
  await admin.end();
  await Promise.all([appDatabase.close(), workerDatabase.close(), systemDatabase.close()]);
  await testDatabase.drop();
});

beforeEach(async () => {
  // Earlier tests' tenants go, so that each pass sees only its own work.
  await admin.query('delete from tenants');
  tenantId = (await seedTenant(admin)).tenantId;
  // The fixture rows are not this suite's subject.
  await admin.query("update tasks set status = 'CANCELLED'");
  await admin.query("update approvals set status = 'CANCELLED', resolved_at = now()");
  await admin.query('delete from schedules');
  await admin.query('delete from events');
  enqueued = [];
  queueDown = false;
  const dependencies = { queue, agents: [agent], clock: Date.now, logger };
  service = new TaskService({ ...dependencies, database: appDatabase });
  schedulerService = new TaskService({ ...dependencies, database: workerDatabase });
  maintenance = { discovery: systemDatabase, database: workerDatabase, logger };
});

const rows = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
  (await admin.query<T>(text, values)).rows;

const newTask = async (input: Record<string, unknown> = { message: 'm' }) => {
  const task = await service.createTask(
    tenantId,
    { agentKey: agent.key, input },
    `key-${uuidv7()}`,
    actor,
  );
  enqueued = [];
  return task.id;
};

const claim = async (taskId: string) => {
  const result = await claimTask(workerDatabase, {
    tenantId,
    taskId,
    agent,
    workerId: 'dead-worker',
    leaseMs: 60_000,
  });
  if (result.kind !== 'claimed') throw new Error(result.kind);
  return result.task;
};

const state = async (taskId: string) =>
  (
    await rows<{ status: string; execution: string | null }>(
      `select t.status, e.status as execution from tasks t
         left join agent_executions e on e.task_id = t.id and e.attempt = t.attempt_count
        where t.id = $1`,
      [taskId],
    )
  )[0];

const expireLease = (taskId: string) =>
  admin.query("update tasks set lease_expires_at = now() - interval '1 hour' where id = $1", [
    taskId,
  ]);

describe('lease reaper', () => {
  const reap = () => reapExpiredLeases(maintenance, schedulerService, { graceMs: 1_000 });

  it('takes back a task whose worker disappeared', async () => {
    const taskId = await newTask();
    await claim(taskId);
    await expireLease(taskId);

    expect(await reap()).toBe(1);
    expect(await state(taskId)).toEqual({ status: 'QUEUED', execution: 'ABANDONED' });
    expect(enqueued).toEqual([expect.objectContaining({ taskId, attempt: 2 })]);
    expect(await reap()).toBe(0);
  });

  it('leaves a task with a live lease, or one that has only just expired', async () => {
    const live = await newTask();
    await claim(live);
    const recent = await newTask();
    await claim(recent);
    await admin.query('update tasks set lease_expires_at = now() where id = $1', [recent]);

    expect(await reapExpiredLeases(maintenance, schedulerService, { graceMs: 60_000 })).toBe(0);
    expect((await state(live))?.status).toBe('RUNNING');
  });

  it.each([
    ['DEAD_LETTERED', 'update tasks set max_attempts = 1 where id = $1'],
    ['CANCELLED', 'update tasks set cancel_requested_at = now() where id = $1'],
  ])('ends a task as %s when it should not run again', async (status, change) => {
    const taskId = await newTask();
    await claim(taskId);
    await admin.query(change, [taskId]);
    await expireLease(taskId);

    await reap();
    expect(await state(taskId)).toEqual({ status, execution: 'ABANDONED' });
    expect(enqueued).toEqual([]);
  });
});

describe('task reconciler', () => {
  const age = (taskId: string) =>
    admin.query(
      `update tasks set dispatched_at = dispatched_at - interval '5 minutes',
         updated_at = updated_at - interval '5 minutes' where id = $1`,
      [taskId],
    );
  const reconcile = () => reconcileTasks(maintenance, schedulerService, STALE);

  it('sends a queued task again once, then leaves it alone for a while', async () => {
    const taskId = await newTask();
    expect(await reconcile()).toBe(0);
    await age(taskId);
    expect(await reconcile()).toBe(1);
    expect(enqueued).toEqual([expect.objectContaining({ taskId, attempt: 1 })]);
    expect(await reconcile()).toBe(0);
  });

  it('dispatches a task whose first dispatch never happened', async () => {
    queueDown = true;
    const taskId = await newTask();
    await admin.query("update tasks set status = 'PENDING', dispatched_at = null where id = $1", [
      taskId,
    ]);
    await age(taskId);
    queueDown = false;

    await reconcile();
    expect((await state(taskId))?.status).toBe('QUEUED');
    expect(enqueued).toHaveLength(1);
  });

  it('tries again later when the queue is still unavailable', async () => {
    const taskId = await newTask();
    await age(taskId);
    queueDown = true;
    await reconcile();
    queueDown = false;
    expect(await reconcile()).toBe(1);
  });

  it('queues a retry only once it is overdue', async () => {
    const taskId = await newTask();
    await admin.query(
      `update tasks set status = 'RETRY_SCHEDULED', attempt_count = 1,
         next_attempt_at = now() + interval '1 hour' where id = $1`,
      [taskId],
    );
    await age(taskId);
    expect(await reconcile()).toBe(0);
    await admin.query(
      "update tasks set next_attempt_at = now() - interval '5 minutes' where id = $1",
      [taskId],
    );
    expect(await reconcile()).toBe(1);
    expect((await state(taskId))?.status).toBe('QUEUED');
    expect(enqueued).toEqual([expect.objectContaining({ taskId, attempt: 2 })]);
  });

  it.each(['SUCCEEDED', 'FAILED', 'CANCELLED', 'WAITING_APPROVAL'])(
    'never sends a %s task',
    async (status) => {
      const taskId = await newTask();
      await admin.query('update tasks set status = $2 where id = $1', [taskId, status]);
      await age(taskId);
      expect(await reconcile()).toBe(0);
    },
  );
});

describe('event reconciler', () => {
  const published: EventJob[] = [];
  const events: EventQueue = {
    publish: (job) => {
      published.push(job);
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };

  const event = async (publishedAgo: string, occurredAgo = publishedAgo) => {
    const eventId = uuidv7();
    await admin.query(
      `insert into events (id, tenant_id, event_type, schema_version, source, correlation_id,
         entity_refs, payload, occurred_at, published_at)
       values ($1, $2, 'FIXTURE', 1, '{"kind":"system"}', $1, '[]', '{}',
         now() - $4::interval, now() - $3::interval)`,
      [eventId, tenantId, publishedAgo, occurredAgo],
    );
    return eventId;
  };

  it('publishes again only what was published and never routed', async () => {
    published.length = 0;
    const lost = await event('5 minutes');
    const routed = await event('5 minutes');
    await admin.query(
      `insert into event_consumptions (tenant_id, event_id, consumer, status)
       values ($1, $2, 'router', 'PROCESSED')`,
      [tenantId, routed],
    );
    await event('1 second');
    await event('5 minutes', '8 days');

    expect(await reconcileEvents(maintenance, events, STALE)).toBe(1);
    expect(published).toEqual([{ tenantId, eventId: lost }]);
  });
});

describe('approval expiry', () => {
  const waiting = async () => {
    const taskId = await newTask({ message: 'pay', requestApproval: true });
    const claimed = await claim(taskId);
    const gateway = new ToolGateway({
      database: workerDatabase,
      externalCommunicationEnabled: false,
      clock: Date.now,
    });
    await gateway.invoke(
      {
        tenantId,
        executionId: claimed.executionId,
        workflowRunId: null,
        rootTaskId: taskId,
        agent,
        lease: claimed.lease,
        signal: new AbortController().signal,
        logger,
      },
      { id: 'pay', name: toolName(simulatePaymentTool.key), input: { amountMicros: 1 } },
      1,
    );
    await admin.query(
      `update tasks set status = 'WAITING_APPROVAL', lease_owner = null, lease_expires_at = null
        where id = $1`,
      [taskId],
    );
    return taskId;
  };

  it('expires an undecided approval and cancels its task', async () => {
    const taskId = await waiting();
    expect(await expireApprovals(maintenance, Date.now)).toBe(0);

    await admin.query(
      `update approvals set requested_at = now() - interval '8 days',
         expires_at = now() - interval '1 day' where task_id = $1`,
      [taskId],
    );
    expect(await expireApprovals(maintenance, Date.now)).toBe(1);
    expect((await state(taskId))?.status).toBe('CANCELLED');
    expect(
      await rows('select status, resolved_by from approvals where task_id = $1', [taskId]),
    ).toEqual([{ status: 'EXPIRED', resolved_by: null }]);
    expect(
      await rows(
        "select actor_kind from audit_logs where action = 'approval.expired' and tenant_id = $1",
        [tenantId],
      ),
    ).toEqual([{ actor_kind: 'system' }]);
  });
});

describe('schedules', () => {
  const addSchedule = async (
    target: { kind: 'task' | 'workflow_run'; input: object },
    { cron = '*/5 * * * *', timezone = 'UTC', due = true } = {},
  ) => {
    const id = uuidv7();
    await admin.query(
      `insert into schedules (id, tenant_id, cron, timezone, target_kind, target_input, next_run_at)
       values ($1, $2, $3, $4, $5, $6, ${due ? "now() - interval '1 hour'" : 'null'})`,
      [id, tenantId, cron, timezone, target.kind, JSON.stringify(target.input)],
    );
    return id;
  };
  const schedule = async (id: string) =>
    (
      await rows<{ enabled: boolean; next_run_at: Date | null; last_run_at: Date | null }>(
        'select enabled, next_run_at, last_run_at from schedules where id = $1',
        [id],
      )
    )[0];
  const scheduled = () =>
    rows<{ id: string; created_by_kind: string; workflow_run_id: string | null }>(
      "select id, created_by_kind, workflow_run_id from tasks where created_by_id = 'scheduler'",
    );
  const run = () => runDueSchedules(maintenance, schedulerService, Date.now);
  const taskTarget = {
    kind: 'task',
    input: { agentKey: agent.key, input: { message: 'tick' } },
  } as const;

  it('creates one task however many missed firings, even with two schedulers', async () => {
    const id = await addSchedule(taskTarget);
    const results = await Promise.all([run(), run(), run()]);

    expect(results.reduce((total, count) => total + count, 0)).toBe(1);
    const [task] = await scheduled();
    expect(task).toMatchObject({ created_by_kind: 'system', workflow_run_id: null });
    expect(enqueued.map((request) => request.taskId)).toEqual([task?.id]);
    const moved = await schedule(id);
    expect(moved?.next_run_at?.getTime()).toBeGreaterThan(Date.now());
    expect(moved?.last_run_at).not.toBeNull();
    expect(await run()).toBe(0);
  });

  it('starts a workflow run with its budget', async () => {
    await addSchedule({
      kind: 'workflow_run',
      input: { kind: 'diagnostic_run', input: { message: 'nightly' }, budgetMicros: '42' },
    });
    await run();
    const [task] = await scheduled();
    expect(
      await rows('select kind, budget_micros, created_by from workflow_runs where id = $1', [
        task?.workflow_run_id,
      ]),
    ).toEqual([{ kind: 'diagnostic_run', budget_micros: '42', created_by: null }]);
  });

  it('waits for the first firing time of a new schedule', async () => {
    const id = await addSchedule(taskTarget, { due: false });
    expect(await run()).toBe(0);
    expect((await schedule(id))?.next_run_at).not.toBeNull();
    expect(await scheduled()).toEqual([]);
  });

  it.each([
    ['a bad cron expression', taskTarget, { cron: 'whenever' }],
    ['six cron fields', taskTarget, { cron: '* * * * * *' }],
    ['an unknown time zone', taskTarget, { timezone: 'Mars/Olympus' }],
    ['a target of the wrong shape', { kind: 'task', input: { nope: true } }, {}],
    ['input the agent rejects', { kind: 'task', input: { agentKey: agent.key, input: {} } }, {}],
    [
      'an unknown kind of run',
      { kind: 'workflow_run', input: { kind: 'x', input: {}, budgetMicros: '1' } },
      {},
    ],
  ] as const)('disables a schedule with %s', async (_label, target, options) => {
    const id = await addSchedule(target, options);
    expect(await run()).toBe(0);
    expect(await schedule(id)).toMatchObject({ enabled: false, next_run_at: null });
    expect(await scheduled()).toEqual([]);
    expect(
      await rows("select 1 from audit_logs where action = 'schedule.disabled' and tenant_id = $1", [
        tenantId,
      ]),
    ).toHaveLength(1);
  });

  it('skips a firing while the agent is disabled, without disabling the schedule', async () => {
    await admin.query(
      `insert into tenant_agent_configs (tenant_id, agent_key, enabled) values ($1, $2, false)`,
      [tenantId, agent.key],
    );
    const id = await addSchedule(taskTarget);
    expect(await run()).toBe(0);
    const moved = await schedule(id);
    expect(moved?.enabled).toBe(true);
    expect(moved?.next_run_at?.getTime()).toBeGreaterThan(Date.now());
  });

  it('computes firing times in the schedule’s time zone', () => {
    const after = new Date('2026-03-01T00:00:00Z');
    expect(nextRun('0 9 * * *', 'Asia/Kolkata', after).toISOString()).toBe(
      '2026-03-01T03:30:00.000Z',
    );
    // Clocks in London move forward on 29 March 2026.
    expect(
      nextRun('0 9 * * *', 'Europe/London', new Date('2026-03-29T00:00:00Z')).toISOString(),
    ).toBe('2026-03-29T08:00:00.000Z');
    expect(() => nextRun('61 * * * *', 'UTC', after)).toThrow(ValidationError);
  });
});

describe('retention', () => {
  it('purges old steps of finished tasks only', async () => {
    // The fixture's own step would otherwise be counted.
    await admin.query('delete from execution_steps');
    const finished = await newTask();
    const resumable = await newTask();
    for (const taskId of [finished, resumable]) {
      const claimed = await claim(taskId);
      await recordStep(workerDatabase, claimed, 0, { type: 'user', text: 'x' });
    }
    await admin.query(
      `update tasks set status = case when id = $1 then 'SUCCEEDED' else 'FAILED' end,
         lease_owner = null, lease_expires_at = null where id in ($1, $2)`,
      [finished, resumable],
    );
    await admin.query("update execution_steps set created_at = now() - interval '100 days'");
    const count = async (taskId: string) =>
      (
        await rows(
          `select 1 from execution_steps s join agent_executions e on e.id = s.execution_id
            where e.task_id = $1`,
          [taskId],
        )
      ).length;

    expect(await purgeExpired(systemDatabase, { executionStepDays: 365 })).toMatchObject({
      executionSteps: 0,
    });
    expect(await purgeExpired(systemDatabase, { executionStepDays: 90 })).toMatchObject({
      executionSteps: 1,
    });
    expect(await count(finished)).toBe(0);
    expect(await count(resumable)).toBe(1);
  });

  it('purges expired idempotency keys', async () => {
    await admin.query("update idempotency_keys set expires_at = now() - interval '1 second'");
    const purged = await purgeExpired(systemDatabase, { executionStepDays: 90 });
    expect(purged.idempotencyKeys).toBeGreaterThan(0);
    expect(await rows('select 1 from idempotency_keys')).toEqual([]);
  });
});
