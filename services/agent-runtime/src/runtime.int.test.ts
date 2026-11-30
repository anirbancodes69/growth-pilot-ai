// The runtime against real PostgreSQL and Redis: PRD §5 criteria 9 and 13.
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

import { createSimulatedProvider } from '@growthpilot/agent-sdk';
import { AGENTS, SUBSCRIPTIONS, systemDiagnosticAgent } from '@growthpilot/agents';
import {
  agentQueueName,
  ApprovalService,
  createEventQueue,
  createTaskQueue,
  defineCompletion,
  reconcileTasks,
  relayEvents,
  syncAgentDefinitions,
  TaskService,
  type TaskQueue,
} from '@growthpilot/control-plane';
import { createDatabase, recordAudit, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { seedTenant } from '@growthpilot/db/fixtures';
import { createLogger, ExternalServiceError, uuidv7, ValidationError } from '@growthpilot/shared';
import { testStackEnv, waitFor } from '@growthpilot/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { simulatedModels, type ModelResolver } from './models.js';
import { startRuntime, type AgentRuntime, type RuntimeOptions } from './runtime.js';

const env = testStackEnv();
const logger = createLogger({ service: 'runtime', env: 'test', version: '0', level: 'silent' });

let testDatabase: TestDatabase;
let appDatabase: Database;
let workerDatabase: Database;
let admin: pg.Client;
let redis: Redis;
let queue: TaskQueue;
let prefix: string;
let tenantId: string;
let service: TaskService;
const runtimes: AgentRuntime[] = [];
const children: ChildProcess[] = [];

beforeAll(async () => {
  testDatabase = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
  appDatabase = createDatabase({ connectionString: testDatabase.appUrl });
  // The runtime connects exactly as in production: with the restricted worker role.
  workerDatabase = createDatabase({ connectionString: testDatabase.workerUrl });
  admin = new pg.Client({ connectionString: testDatabase.adminUrl });
  await admin.connect();
});

afterAll(async () => {
  await admin.end();
  await workerDatabase.close();
  await appDatabase.close();
  await testDatabase.drop();
});

beforeEach(async () => {
  prefix = `rt:${uuidv7()}`;
  redis = new Redis(env.TEST_REDIS_URL);
  queue = createTaskQueue({ connection: redis, logger, prefix });
  // Definitions are registered per test database; tests may only alter code-side limits.
  await syncAgentDefinitions(appDatabase, AGENTS);
  tenantId = (await seedTenant(admin)).tenantId;
  service = new TaskService({
    database: appDatabase,
    queue,
    agents: AGENTS,
    clock: Date.now,
    logger,
  });
});

afterEach(async () => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.stop().catch(() => undefined)));
  await queue.close();
  redis.disconnect();
});

async function start(options: Partial<RuntimeOptions> = {}): Promise<AgentRuntime> {
  const runtime = await startRuntime({
    database: workerDatabase,
    redisUrl: env.TEST_REDIS_URL,
    agents: AGENTS,
    subscriptions: SUBSCRIPTIONS,
    models: simulatedModels,
    logger,
    leaseMs: 2_000,
    externalCommunicationEnabled: false,
    queuePrefix: prefix,
    ...options,
  });
  runtimes.push(runtime);
  return runtime;
}

const actor = { kind: 'system', id: 'test' } as const;

const ownerOf = async (tenant: string) =>
  (
    await rows<{ user_id: string }>('select user_id from memberships where tenant_id = $1', [
      tenant,
    ])
  )[0]?.user_id ?? '';

async function createRun(input: object): Promise<{ runId: string; taskId: string }> {
  const run = await service.createWorkflowRun(
    tenantId,
    { kind: 'diagnostic_run', input: input as Record<string, unknown>, budgetMicros: '1000000' },
    `key-${uuidv7()}`,
    actor,
  );
  return { runId: run.id, taskId: run.tasks[0]?.id ?? '' };
}

const task = (taskId: string) => service.getTask(tenantId, taskId);

const waitForStatus = (taskId: string, status: string, timeoutMs = 20_000) =>
  waitFor(
    async () => {
      const current = await task(taskId);
      return current.status === status ? current : undefined;
    },
    { timeoutMs },
  );

const rows = async <T extends pg.QueryResultRow>(text: string, values: unknown[]) =>
  (await admin.query<T>(text, values)).rows;

const echoCalls = async (taskId: string) =>
  rows<{ status: string }>(
    `select c.status from tool_calls c
       join agent_executions e on e.id = c.execution_id
      where e.task_id = $1 and c.tool_key = 'diagnostic.echo'`,
    [taskId],
  );

describe('running a task', () => {
  it('completes a workflow run and records everything', async () => {
    await start();
    const { runId, taskId } = await createRun({ message: 'ping', steps: 2 });
    const done = await waitForStatus(taskId, 'SUCCEEDED');

    expect(done.output).toEqual({ echoed: ['ping (1)', 'ping (2)'], completed: true });
    expect(done.executions).toEqual([
      expect.objectContaining({ attempt: 1, status: 'SUCCEEDED', error: null }),
    ]);
    expect(done.executions[0]?.inputTokens).toBeGreaterThan(0);
    await expect(service.getWorkflowRun(tenantId, runId)).resolves.toMatchObject({
      status: 'SUCCEEDED',
    });
    const steps = await rows<{ kind: string }>(
      `select s.kind from execution_steps s join agent_executions e on e.id = s.execution_id
        where e.task_id = $1 order by s.step_no`,
      [taskId],
    );
    expect(steps.map((step) => step.kind)).toEqual([
      'SYSTEM',
      'MODEL_TURN',
      'TOOL_RESULT',
      'MODEL_TURN',
      'TOOL_RESULT',
      'MODEL_TURN',
    ]);
    const decisions = await rows(
      `select d.decision from tool_calls c join policy_decisions d on d.id = c.policy_decision_id
        join agent_executions e on e.id = c.execution_id where e.task_id = $1`,
      [taskId],
    );
    expect(decisions).toEqual([{ decision: 'ALLOW' }, { decision: 'ALLOW' }]);
  });

  it('survives a flaky tool: each failure is recorded and the work completes', async () => {
    await start();
    const { taskId } = await createRun({ message: 'flaky', toolFailures: 2 });
    const done = await waitForStatus(taskId, 'SUCCEEDED');

    // The model saw the failures and carried on; the task was not retried.
    expect(done.executions.map((execution) => execution.status)).toEqual(['SUCCEEDED']);
    expect(done.output).toEqual({ echoed: ['flaky (1)'], completed: true });
    const calls = await rows(
      `select c.status, d.decision from tool_calls c
         join policy_decisions d on d.id = c.policy_decision_id
         join agent_executions e on e.id = c.execution_id
        where e.task_id = $1 and c.tool_key = 'diagnostic.flaky' order by c.id`,
      [taskId],
    );
    expect(calls).toEqual([
      { status: 'FAILED', decision: 'ALLOW' },
      { status: 'FAILED', decision: 'ALLOW' },
      { status: 'SUCCEEDED', decision: 'ALLOW' },
    ]);
  });

  it('runs a task that was queued before any worker started', async () => {
    const { taskId } = await createRun({ message: 'early' });
    await start();
    await waitForStatus(taskId, 'SUCCEEDED');
  });

  it('executes once when the same job is published again', async () => {
    const { taskId } = await createRun({ message: 'once', delayMs: 200 });
    await queue.enqueue({ tenantId, taskId, agentKey: 'system_diagnostic', attempt: 99 });
    await start();
    const done = await waitForStatus(taskId, 'SUCCEEDED');
    expect(done.executions).toHaveLength(1);
    expect(await echoCalls(taskId)).toHaveLength(1);
  });

  it.each([
    ['APPROVED', 'SUCCEEDED'],
    ['REJECTED', 'CANCELLED'],
  ] as const)('after a payment is %s the task ends %s', async (outcome, status) => {
    await start();
    const { taskId } = await createRun({ message: 'pay', steps: 2, requestApproval: true });
    await waitForStatus(taskId, 'WAITING_APPROVAL');
    const approvals = new ApprovalService({
      database: appDatabase,
      dispatch: (tenant, id) => service.dispatch(tenant, id),
      clock: Date.now,
    });
    const owner = { userId: await ownerOf(tenantId), role: 'OWNER' } as const;
    const [pending] = (
      await approvals.list(tenantId, { status: 'PENDING', limit: 10 }, owner)
    ).data.filter((approval) => approval.taskId === taskId);

    await approvals.resolve(tenantId, pending?.id ?? '', outcome, 'checked', owner);
    const done = await waitForStatus(taskId, status);

    // Nothing done before the pause was repeated.
    expect(await echoCalls(taskId)).toHaveLength(2);
    if (outcome === 'APPROVED') {
      expect(done.output).toEqual({ echoed: ['pay (1)', 'pay (2)'], completed: true });
      expect(done.executions.map((execution) => execution.status)).toEqual([
        'SUSPENDED',
        'SUCCEEDED',
      ]);
    }
    const payments = await rows<{ status: string }>(
      `select c.status from tool_calls c join agent_executions e on e.id = c.execution_id
        where e.task_id = $1 and c.tool_key = 'diagnostic.simulate_payment'`,
      [taskId],
    );
    expect(payments).toEqual([{ status: outcome === 'APPROVED' ? 'SUCCEEDED' : 'DENIED' }]);
  });

  it('follows events and task requests until the chain ends', async () => {
    await start();
    const system = createDatabase({ connectionString: testDatabase.systemUrl });
    const events = createEventQueue({ connection: redis, logger, prefix });
    const { runId } = await createRun({ message: 'chain', followUps: 2, delegations: 1 });

    const finished = await waitFor(
      async () => {
        await relayEvents({ discovery: system, database: workerDatabase, queue: events, logger });
        const run = await service.getWorkflowRun(tenantId, runId);
        // The first task, two follow-ups from events and one that was requested.
        return run.tasks.length === 4 && run.status === 'SUCCEEDED' ? run : undefined;
      },
      { timeoutMs: 30_000 },
    );
    expect(finished.tasks.map((item) => item.status)).toEqual(Array(4).fill('SUCCEEDED'));
    await events.close();
    await system.close();
  });

  it('completes every task after its queues are wiped mid-run', async () => {
    await start();
    const created = await Promise.all(
      Array.from({ length: 7 }, (_, index) =>
        createRun({ message: `wipe ${String(index)}`, delayMs: 400 }),
      ),
    );
    // Some tasks are running and the rest wait; then everything in Redis goes.
    await waitFor(async () => {
      const list = await service.listTasks(tenantId, { status: 'RUNNING', limit: 50 });
      return list.data.length > 0;
    });
    const keys = await redis.keys(`${prefix}:*`);
    expect(keys.length).toBeGreaterThan(0);
    await redis.del(...keys);

    const system = createDatabase({ connectionString: testDatabase.systemUrl });
    const maintenance = { discovery: system, database: workerDatabase, logger };
    await waitFor(
      async () => {
        await reconcileTasks(maintenance, service, { staleMs: 1_000 });
        const list = await service.listTasks(tenantId, { status: 'SUCCEEDED', limit: 50 });
        return created.every(({ taskId }) => list.data.some((item) => item.id === taskId));
      },
      { timeoutMs: 30_000, intervalMs: 500 },
    );
    await system.close();
  });

  it('stops a run when its budget cannot cover the next model call', async () => {
    // One micro-USD per output token. A call reserves 2,000 (the agent's output
    // limit) and the simulated model then reports using 20.
    const price = { input: 0n, output: 1_000_000n, cacheWrite: 0n, cacheRead: 0n };
    await start({ prices: { simulated: { rates: price, source: 'ESTIMATED' } } });
    // Three calls fit; after them, less than one reservation remains.
    const run = await service.createWorkflowRun(
      tenantId,
      { kind: 'diagnostic_run', input: { message: 'poor', steps: 5 }, budgetMicros: '2050' },
      `key-${uuidv7()}`,
      actor,
    );
    const taskId = run.tasks[0]?.id ?? '';
    const stopped = await waitForStatus(taskId, 'CANCELLED');

    expect(stopped.lastError).toMatchObject({ name: 'BudgetExhaustedError', retryable: false });
    const spent = BigInt((await service.getWorkflowRun(tenantId, run.id)).spentMicros);
    expect(spent).toBe(60n);
    // Each tool call that was started also finished: nothing was left half done.
    const calls = await echoCalls(taskId);
    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.status === 'SUCCEEDED')).toBe(true);
    expect(
      await rows('select 1 from budget_reservations where tenant_id = $1', [tenantId]),
    ).toHaveLength(0);
  });

  it('discards a malformed job instead of retrying it forever', async () => {
    await start();
    const raw = new Queue(agentQueueName('system_diagnostic'), { connection: redis, prefix });
    await raw.add('task', { tenantId: 'nonsense' }, { removeOnComplete: true });
    await waitFor(async () => {
      const counts = await raw.getJobCounts('waiting', 'active', 'delayed');
      return Object.values(counts).every((count) => count === 0);
    });
    await raw.close();
  });

  it('ignores a job that names the wrong tenant', async () => {
    const other = (await seedTenant(admin)).tenantId;
    const { taskId } = await createRun({ message: 'mine' });
    await start({ queuePrefix: `${prefix}:isolated` });
    const forged = createTaskQueue({ connection: redis, logger, prefix: `${prefix}:isolated` });
    await forged.enqueue({ tenantId: other, taskId, agentKey: 'system_diagnostic', attempt: 1 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await task(taskId)).toMatchObject({ status: 'QUEUED', executions: [] });
    await forged.close();
  });
});

describe('failures', () => {
  it('retries a retryable failure and resumes from the checkpoint', async () => {
    await start();
    const { taskId } = await createRun({ message: 'flaky', steps: 2, fail: 'once' });
    const done = await waitForStatus(taskId, 'SUCCEEDED');
    expect(done.executions.map((execution) => execution.status)).toEqual(['FAILED', 'SUCCEEDED']);
    expect(done.executions[0]?.error).toEqual({
      name: 'ExternalServiceError',
      message: 'Simulated model provider outage',
      retryable: true,
    });
    // The first step was not repeated by the second attempt.
    expect(await echoCalls(taskId)).toHaveLength(2);
    expect(done.lastError).toBeNull();
  });

  it('dead-letters a task after its last attempt, and allows a manual retry', async () => {
    await start();
    const { runId, taskId } = await createRun({ message: 'down', fail: 'always' });
    const dead = await waitForStatus(taskId, 'DEAD_LETTERED');
    expect(dead.executions).toHaveLength(3);
    expect(dead.lastError).toMatchObject({ retryable: true });
    await expect(service.getWorkflowRun(tenantId, runId)).resolves.toMatchObject({
      status: 'FAILED',
    });

    await service.retryTask(tenantId, taskId, actor);
    const again = await waitFor(
      async () => {
        const current = await task(taskId);
        return current.executions.length === 6 && current.status === 'DEAD_LETTERED' && current;
      },
      { timeoutMs: 30_000 },
    );
    expect(again.maxAttempts).toBe(6);
  });

  it('fails at once when the model refuses', async () => {
    await start();
    const { taskId } = await createRun({ message: 'no', fail: 'refuse' });
    const failed = await waitForStatus(taskId, 'FAILED');
    expect(failed.executions).toHaveLength(1);
    expect(failed.lastError).toMatchObject({ name: 'ModelRefusalError', retryable: false });
  });

  it('never stores the details of unexpected errors', async () => {
    const leaky: ModelResolver = () => ({
      model: 'simulated',
      llm: {
        name: 'leaky',
        complete: () => Promise.reject(new Error('connect postgres://u:hunter2@db')),
      },
    });
    await start({ models: leaky });
    const { taskId } = await createRun({ message: 'x' });
    const failed = await waitForStatus(taskId, 'FAILED');
    expect(JSON.stringify(failed)).not.toContain('hunter2');
    expect(failed.lastError).toEqual({
      name: 'Error',
      message: 'Unexpected error',
      retryable: false,
    });
  });

  it('times out an execution and retries it', async () => {
    // A model that never answers.
    const silent: ModelResolver = () => ({
      model: 'simulated',
      llm: {
        name: 'silent',
        complete: (_request, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(signal.reason as Error);
            });
          }),
      },
    });
    const impatient = AGENTS.map((agent) => ({
      ...agent,
      limits: { ...agent.limits, timeoutMs: 300 },
    }));
    // Register the shipped definition, then serve with the shorter limit, under
    // versions no shipped agent uses.
    const runtime = await startRuntime({
      database: workerDatabase,
      redisUrl: env.TEST_REDIS_URL,
      agents: impatient.map((agent) => ({ ...agent, version: '99.0.1' })),
      subscriptions: [],
      models: silent,
      logger,
      leaseMs: 2_000,
      externalCommunicationEnabled: false,
      queuePrefix: prefix,
    });
    runtimes.push(runtime);
    const { taskId } = await createRun({ message: 'slow' });
    const result = await waitFor(
      async () => {
        const current = await task(taskId);
        return current.executions.some((e) => e.status === 'TIMED_OUT') && current;
      },
      { timeoutMs: 20_000 },
    );
    expect(result.executions[0]?.error).toMatchObject({ name: 'TimeoutError', retryable: true });
  });
});

describe('committing what a success changes (ADR-0022)', () => {
  /** Stands in for a domain table: something the worker role may write. */
  const noting = (before: () => void = () => undefined) =>
    defineCompletion(systemDiagnosticAgent, async (tx, done) => {
      before();
      await recordAudit(tx, {
        tenantId: done.tenantId,
        actorKind: 'agent',
        actorId: systemDiagnosticAgent.key,
        action: 'test.domain_write',
        targetRef: { type: 'task', id: done.taskId },
        metadata: { message: done.input.message, echoed: done.output.echoed },
      });
      return [
        {
          eventType: 'DIAGNOSTIC_COMPLETED',
          schemaVersion: 1,
          entityRefs: [{ type: 'task', id: done.taskId }],
          payload: { taskId: done.taskId, message: done.input.message, followUps: 0 },
        },
      ];
    });

  const written = () =>
    rows<{ metadata: unknown }>(
      "select metadata from audit_logs where tenant_id = $1 and action = 'test.domain_write'",
      [tenantId],
    );
  const announced = () =>
    rows("select 1 from events where tenant_id = $1 and event_type = 'DIAGNOSTIC_COMPLETED'", [
      tenantId,
    ]);

  it('writes the domain rows and the events together with the success', async () => {
    await start({ completions: [noting()] });
    const { taskId } = await createRun({ message: 'commit' });
    await waitForStatus(taskId, 'SUCCEEDED');

    expect(await written()).toEqual([{ metadata: { message: 'commit', echoed: ['commit (1)'] } }]);
    expect(await announced()).toHaveLength(1);
  });

  it('keeps nothing and fails the task when the writes are refused', async () => {
    const refusing = defineCompletion(systemDiagnosticAgent, async (tx, done) => {
      await noting().commit(tx, done);
      throw new ValidationError('The result cannot be stored');
    });
    await start({ completions: [refusing] });
    const { taskId } = await createRun({ message: 'refused' });
    const failed = await waitForStatus(taskId, 'FAILED');

    expect(failed.lastError).toMatchObject({ message: 'The result cannot be stored' });
    expect(failed.output).toBeNull();
    expect(failed.executions.map((execution) => execution.status)).toEqual(['FAILED']);
    expect(await written()).toEqual([]);
    expect(await announced()).toEqual([]);
  });

  it('refuses an event the agent does not declare', async () => {
    const overreaching = defineCompletion(systemDiagnosticAgent, async (tx, done) => {
      await noting().commit(tx, done);
      return [
        {
          eventType: 'APPROVAL_RESOLVED',
          schemaVersion: 1,
          entityRefs: [],
          payload: { approvalId: uuidv7(), decision: 'APPROVED', taskId: done.taskId },
        },
      ];
    });
    await start({ completions: [overreaching] });
    const { taskId } = await createRun({ message: 'overreach' });
    await waitForStatus(taskId, 'FAILED');
    expect(await written()).toEqual([]);
    expect(await announced()).toEqual([]);
  });

  it('commits again after a temporary refusal, without repeating the model’s work', async () => {
    let refusals = 1;
    const flaky = noting(() => {
      if (refusals > 0) {
        refusals -= 1;
        throw new ExternalServiceError('Temporarily unable to store');
      }
    });
    await start({ completions: [flaky] });
    const { taskId } = await createRun({ message: 'again' });
    const done = await waitForStatus(taskId, 'SUCCEEDED');

    expect(done.executions.map((execution) => execution.status)).toEqual(['FAILED', 'SUCCEEDED']);
    // The second attempt resumed from the recorded answer.
    expect(done.executions[1]?.inputTokens).toBe(0);
    expect(await written()).toHaveLength(1);
    expect(await announced()).toHaveLength(1);
  });

  it('refuses to start with a completion for an agent it does not know', async () => {
    const stray = { ...noting(), agentKey: 'outreach' };
    await expect(start({ completions: [stray] })).rejects.toThrow('Unknown or repeated');
  });
});

describe('approval', () => {
  it('pauses for approval, then runs the approved action exactly once', async () => {
    await start();
    const { taskId } = await createRun({ message: 'pay', requestApproval: true });
    const waiting = await waitForStatus(taskId, 'WAITING_APPROVAL');
    expect(waiting.executions).toEqual([expect.objectContaining({ status: 'SUSPENDED' })]);
    const pending = await rows<{ id: string; status: string; action_class: string }>(
      'select id, status, action_class from approvals where task_id = $1',
      [taskId],
    );
    expect(pending).toEqual([
      { id: expect.any(String) as string, status: 'PENDING', action_class: 'FINANCIAL' },
    ]);

    // Performs the effect of an approval directly, without the approval service.
    await admin.query(
      "update approvals set status = 'APPROVED', resolved_at = now() where task_id = $1",
      [taskId],
    );
    await admin.query("update tasks set status = 'QUEUED' where id = $1", [taskId]);
    await queue.enqueue({ tenantId, taskId, agentKey: 'system_diagnostic', attempt: 2 });

    const done = await waitForStatus(taskId, 'SUCCEEDED');
    expect(done.executions).toHaveLength(2);
    const payments = await rows(
      `select c.status from tool_calls c join agent_executions e on e.id = c.execution_id
        where e.task_id = $1 and c.tool_key = 'diagnostic.simulate_payment'`,
      [taskId],
    );
    expect(payments).toEqual([{ status: 'SUCCEEDED' }]);
    expect(await echoCalls(taskId)).toHaveLength(1);
  });
});

describe('cancellation and shutdown', () => {
  it('stops a running task', async () => {
    await start();
    const { runId, taskId } = await createRun({ message: 'long', delayMs: 30_000 });
    await waitForStatus(taskId, 'RUNNING');
    await service.cancelTask(tenantId, taskId, actor);
    const cancelled = await waitForStatus(taskId, 'CANCELLED', 5_000);
    expect(cancelled.executions).toEqual([expect.objectContaining({ status: 'CANCELLED' })]);
    await expect(service.getWorkflowRun(tenantId, runId)).resolves.toMatchObject({
      status: 'CANCELLED',
    });
  });

  it('hands a running task back on shutdown without using up an attempt', async () => {
    const first = await start();
    const { taskId } = await createRun({ message: 'handover', delayMs: 700 });
    await waitForStatus(taskId, 'RUNNING');
    await first.stop();
    expect(await task(taskId)).toMatchObject({
      status: 'QUEUED',
      attemptCount: 1,
      maxAttempts: 4,
      executions: [expect.objectContaining({ status: 'ABANDONED' })],
    });
    await start();
    const done = await waitForStatus(taskId, 'SUCCEEDED');
    expect(done.executions).toHaveLength(2);
  });

  it('cancels instead of running when the agent was disabled meanwhile', async () => {
    const { taskId } = await createRun({ message: 'late' });
    await admin.query(
      "insert into tenant_agent_configs (tenant_id, agent_key, enabled) values ($1, 'system_diagnostic', false)",
      [tenantId],
    );
    await start();
    const cancelled = await waitForStatus(taskId, 'CANCELLED');
    expect(cancelled.executions).toEqual([]);
    expect(cancelled.lastError).toMatchObject({ name: 'AgentDisabled' });
  });

  it('respects the per-tenant concurrency limit', async () => {
    const single = AGENTS.map((agent) => ({
      ...agent,
      version: '99.0.2',
      concurrency: { perTenant: 1, global: 4 },
    }));
    let running = 0;
    let peak = 0;
    const counting: ModelResolver = (agent, context) => {
      const inner = createSimulatedProvider(agent, context);
      return {
        model: 'simulated',
        llm: {
          name: 'counting',
          async complete(request, signal) {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise((resolve) => setTimeout(resolve, 100));
            running -= 1;
            return inner.complete(request, signal);
          },
        },
      };
    };
    await start({ agents: single, models: counting });
    const ids = [
      (await createRun({ message: 'a' })).taskId,
      (await createRun({ message: 'b' })).taskId,
      (await createRun({ message: 'c' })).taskId,
    ];
    for (const id of ids) await waitForStatus(id, 'SUCCEEDED');
    expect(peak).toBe(1);
  });
});

describe('crash recovery (PRD §5 criterion 13)', () => {
  it('completes a task whose worker process was killed mid-execution', async () => {
    const child = spawn(
      process.execPath,
      ['--conditions=development', '--import', '@swc-node/register/esm-register', 'src/main.ts'],
      {
        cwd: join(import.meta.dirname, '..'),
        env: {
          PATH: process.env['PATH'],
          NODE_ENV: 'test',
          DATABASE_URL: testDatabase.workerUrl,
          REDIS_URL: env.TEST_REDIS_URL,
          QUEUE_PREFIX: prefix,
          TASK_LEASE_SECONDS: '2',
          HEARTBEAT_FILE: `/tmp/heartbeat-${uuidv7()}`,
        },
        stdio: 'ignore',
      },
    );
    children.push(child);

    const { runId, taskId } = await createRun({ message: 'survive', steps: 2, delayMs: 1_500 });
    // Wait until the first step is checkpointed and the second is under way.
    await waitFor(
      async () => {
        const calls = await echoCalls(taskId);
        return calls.length === 2 && calls.some((call) => call.status === 'STARTED');
      },
      { timeoutMs: 20_000 },
    );
    child.kill('SIGKILL');
    expect(await task(taskId)).toMatchObject({ status: 'RUNNING' });

    await start();
    const done = await waitForStatus(taskId, 'SUCCEEDED', 30_000);
    expect(done.executions.map((execution) => execution.status)).toEqual([
      'ABANDONED',
      'SUCCEEDED',
    ]);
    expect(done.output).toEqual({ echoed: ['survive (1)', 'survive (2)'], completed: true });
    // The finished step was kept; the interrupted one was completed, not duplicated.
    expect(await echoCalls(taskId)).toEqual([{ status: 'SUCCEEDED' }, { status: 'SUCCEEDED' }]);
    await expect(service.getWorkflowRun(tenantId, runId)).resolves.toMatchObject({
      status: 'SUCCEEDED',
    });
  });
});
