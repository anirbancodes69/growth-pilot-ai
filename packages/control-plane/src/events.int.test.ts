// FR-EVT-1: events are recorded with the change they describe, published at least
// once, and each subscription creates its task exactly once.
import { toolName, type Subscription } from '@growthpilot/agent-sdk';
import { SUBSCRIPTIONS, systemDiagnosticAgent } from '@growthpilot/agents';
import type { DomainEvent } from '@growthpilot/contracts';
import { createDatabase, withTenant, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { seedTenant } from '@growthpilot/db/fixtures';
import { createLogger, ExternalServiceError, uuidv7 } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MAX_EVENT_ATTEMPTS, type EventJob, type EventQueue } from './event-queue.js';
import { appendEvent, APPROVAL_PRODUCER } from './events.js';
import { claimTask, endExecution } from './execution.js';
import type { EnqueueRequest, TaskQueue } from './queue.js';
import { syncAgentDefinitions } from './registry.js';
import { relayEvents } from './relay.js';
import { routeEvent } from './router.js';
import { MAX_CHAIN_TASKS, MAX_TASK_DEPTH } from './task-guards.js';
import { TaskService } from './task-service.js';
import { ToolGateway } from './tool-gateway.js';

const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });
const agent = systemDiagnosticAgent;
const actor = { kind: 'system', id: 'test' } as const;

let testDatabase: TestDatabase;
let appDatabase: Database;
let workerDatabase: Database;
let systemDatabase: Database;
let admin: pg.Client;
let tenantId: string;
let enqueued: EnqueueRequest[];
let service: TaskService;
/** The same service, connected as the runtime is. */
let workerService: TaskService;

const queue: TaskQueue = {
  enqueue: (request) => {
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
  enqueued = [];
  // Only this test's events are unpublished.
  await admin.query('update events set published_at = now() where published_at is null');
  tenantId = (await seedTenant(admin)).tenantId;
  await admin.query('update events set published_at = now() where published_at is null');
  const dependencies = { queue, agents: [agent], clock: Date.now, logger };
  service = new TaskService({ ...dependencies, database: appDatabase });
  workerService = new TaskService({ ...dependencies, database: workerDatabase });
});

const rows = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
  (await admin.query<T>(text, values)).rows;

const createRun = async (input: Record<string, unknown>) => {
  const run = await service.createWorkflowRun(
    tenantId,
    { kind: 'diagnostic_run', input, budgetMicros: '1000000' },
    `key-${uuidv7()}`,
    actor,
  );
  return { runId: run.id, taskId: run.tasks[0]?.id ?? '' };
};

const claim = async (taskId: string) => {
  const result = await claimTask(workerDatabase, {
    tenantId,
    taskId,
    agent,
    workerId: 'test',
    leaseMs: 60_000,
  });
  if (result.kind !== 'claimed') throw new Error(`not claimed: ${result.kind}`);
  return result.task;
};

/** Runs a task to success, which records whatever it publishes. */
const succeed = async (taskId: string) => {
  const claimed = await claim(taskId);
  await endExecution(workerDatabase, claimed, agent, {
    kind: 'succeeded',
    output: { echoed: [], completed: true },
  });
};

const eventsOf = (correlationId: string) =>
  rows<{ id: string; event_type: string; causation_id: string; published_at: Date | null }>(
    'select id, event_type, causation_id, published_at from events where correlation_id = $1 order by id',
    [correlationId],
  );

const tasksOf = (runId: string) =>
  rows<{ id: string; depth: number; status: string; parent_task_id: string | null }>(
    'select id, depth, status, parent_task_id from tasks where workflow_run_id = $1 order by id',
    [runId],
  );

const consumptions = (eventId: string) =>
  rows<{ consumer: string; status: string; attempts: number }>(
    'select consumer, status, attempts from event_consumptions where event_id = $1 order by consumer',
    [eventId],
  );

const route = (eventId: string, subscriptions: readonly Subscription[] = SUBSCRIPTIONS) =>
  routeEvent(
    { database: workerDatabase, tasks: workerService, subscriptions, logger },
    { tenantId, eventId },
  );

/** A finished run whose only task published one event. */
const publishedRun = async (input: Record<string, unknown> = { message: 'e', followUps: 1 }) => {
  const run = await createRun(input);
  await succeed(run.taskId);
  const [event] = await eventsOf(run.runId);
  if (!event) throw new Error('no event');
  return { ...run, eventId: event.id };
};

describe('the outbox', () => {
  it('records the event together with the success that caused it', async () => {
    const { runId, taskId } = await createRun({ message: 'e', followUps: 2 });
    await succeed(taskId);

    expect(await eventsOf(runId)).toEqual([
      expect.objectContaining({
        event_type: 'DIAGNOSTIC_COMPLETED',
        causation_id: taskId,
        published_at: null,
      }),
    ]);
  });

  it('records nothing when the task asked for no follow-up', async () => {
    const { runId, taskId } = await createRun({ message: 'e' });
    await succeed(taskId);
    expect(await eventsOf(runId)).toEqual([]);
  });

  const draft = {
    eventType: 'APPROVAL_RESOLVED',
    schemaVersion: 1,
    entityRefs: [],
    payload: { approvalId: uuidv7(), decision: 'APPROVED', taskId: uuidv7() },
  };

  it('leaves no event behind when the transaction rolls back', async () => {
    const correlationId = uuidv7();
    await expect(
      withTenant(appDatabase.db, tenantId, async (tx) => {
        await appendEvent(tx, {
          tenantId,
          producer: APPROVAL_PRODUCER,
          draft,
          correlationId,
          causationId: null,
        });
        throw new Error('the change failed');
      }),
    ).rejects.toThrow('the change failed');
    expect(await eventsOf(correlationId)).toEqual([]);
  });

  it.each([
    ['a type the producer does not own', { eventType: 'DIAGNOSTIC_COMPLETED' }],
    ['a payload that breaks the contract', { payload: { approvalId: 'nope' } }],
    ['an unknown version', { schemaVersion: 9 }],
  ])('refuses %s', async (_label, change) => {
    const correlationId = uuidv7();
    await expect(
      withTenant(appDatabase.db, tenantId, (tx) =>
        appendEvent(tx, {
          tenantId,
          producer: APPROVAL_PRODUCER,
          draft: { ...draft, ...change },
          correlationId,
          causationId: null,
        }),
      ),
    ).rejects.toThrow();
    expect(await eventsOf(correlationId)).toEqual([]);
  });
});

describe('the relay', () => {
  const published: EventJob[] = [];
  let failAfter = Number.POSITIVE_INFINITY;
  const eventQueue: EventQueue = {
    publish: (job) => {
      if (published.length >= failAfter) return Promise.reject(new Error('queue down'));
      published.push(job);
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
  const relay = () =>
    relayEvents({
      discovery: systemDatabase,
      database: workerDatabase,
      queue: eventQueue,
      logger,
    });

  beforeEach(() => {
    published.length = 0;
    failAfter = Number.POSITIVE_INFINITY;
  });

  it('publishes every tenant’s events once and marks them', async () => {
    const mine = await publishedRun();
    const first = tenantId;
    tenantId = (await seedTenant(admin)).tenantId;
    await admin.query("update events set published_at = now() where event_type = 'FIXTURE'");
    const theirs = await publishedRun();

    expect(await relay()).toBe(2);
    expect(published).toEqual([
      { tenantId: first, eventId: mine.eventId },
      { tenantId, eventId: theirs.eventId },
    ]);
    expect(await relay()).toBe(0);
  });

  it('keeps what it could not publish for a later pass', async () => {
    const one = await publishedRun();
    const two = await publishedRun();
    failAfter = 1;

    expect(await relay()).toBe(1);
    expect((await eventsOf(one.runId))[0]?.published_at).not.toBeNull();
    expect((await eventsOf(two.runId))[0]?.published_at).toBeNull();
    failAfter = Number.POSITIVE_INFINITY;
    expect(await relay()).toBe(1);
  });
});

describe('the event router', () => {
  it('creates one follow-up however often the event is delivered', async () => {
    const { runId, taskId, eventId } = await publishedRun();
    expect(
      (await rows('select status from workflow_runs where id = $1', [runId]))[0],
    ).toMatchObject({ status: 'SUCCEEDED' });

    await Promise.all([route(eventId), route(eventId), route(eventId)]);
    await route(eventId);

    const all = await tasksOf(runId);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ depth: 1, status: 'QUEUED', parent_task_id: taskId });
    // The follow-up reopened the finished run, and was handed to its queue.
    expect(
      (await rows('select status from workflow_runs where id = $1', [runId]))[0],
    ).toMatchObject({ status: 'RUNNING' });
    expect(enqueued.map((request) => request.taskId)).toContain(all[1]?.id);
    expect(await consumptions(eventId)).toEqual([
      { consumer: 'router', status: 'PROCESSED', attempts: expect.any(Number) as number },
      { consumer: 'system_diagnostic.follow_up', status: 'PROCESSED', attempts: 1 },
    ]);
  });

  it('handles events in any order', async () => {
    const older = await publishedRun();
    const newer = await publishedRun();
    await route(newer.eventId);
    await route(older.eventId);
    expect(await tasksOf(older.runId)).toHaveLength(2);
    expect(await tasksOf(newer.runId)).toHaveLength(2);
  });

  it('marks an event nobody subscribes to', async () => {
    const { eventId } = await publishedRun();
    await route(eventId, []);
    expect(await consumptions(eventId)).toEqual([
      { consumer: 'router', status: 'PROCESSED', attempts: 1 },
    ]);
  });

  it('cannot reach an event of another tenant', async () => {
    const { runId, eventId } = await publishedRun();
    tenantId = (await seedTenant(admin)).tenantId;
    await route(eventId);
    expect(await tasksOf(runId)).toHaveLength(1);
    expect(await consumptions(eventId)).toEqual([]);
  });

  it('starts nothing for a cancelled run', async () => {
    const { runId, eventId } = await publishedRun();
    await admin.query("update workflow_runs set status = 'CANCELLED' where id = $1", [runId]);
    await route(eventId);
    expect(await tasksOf(runId)).toHaveLength(1);
  });

  const refusals = () =>
    rows<{ reason_code: string }>(
      "select reason_code from policy_decisions where tenant_id = $1 and decision = 'DENY'",
      [tenantId],
    );

  it('records a refusal when the target agent is disabled', async () => {
    const { runId, eventId } = await publishedRun();
    await admin.query(
      `insert into tenant_agent_configs (tenant_id, agent_key, enabled)
       values ($1, 'system_diagnostic', false)`,
      [tenantId],
    );
    await route(eventId);
    expect(await tasksOf(runId)).toHaveLength(1);
    expect(await refusals()).toEqual([{ reason_code: 'TARGET_AGENT_DISABLED' }]);
  });

  it('stops a chain at the task limit', async () => {
    const { runId, eventId } = await publishedRun();
    await admin.query('update workflow_runs set max_tasks = 1 where id = $1', [runId]);
    await route(eventId);
    expect(await tasksOf(runId)).toHaveLength(1);
    expect(await refusals()).toEqual([{ reason_code: 'LOOP_GUARD' }]);
  });

  it('follows a chain only to the maximum depth', async () => {
    const { runId, taskId, eventId } = await publishedRun();
    // Stand in for a long chain: only the parent's depth is consulted.
    await admin.query('alter table tasks drop constraint ck_tasks_lineage');
    await admin.query('update tasks set depth = $2 where id = $1', [taskId, MAX_TASK_DEPTH]);
    await route(eventId);
    expect(await tasksOf(runId)).toHaveLength(1);
    expect(await refusals()).toEqual([{ reason_code: 'LOOP_GUARD' }]);
  });

  it('refuses to handle the same entity twice in one chain', async () => {
    const { runId, taskId, eventId } = await publishedRun();
    await admin.query(
      `update tasks set primary_entity_type = 'task', primary_entity_id = id where id = $1`,
      [taskId],
    );
    await route(eventId);
    expect(await tasksOf(runId)).toHaveLength(1);
    expect(await refusals()).toEqual([{ reason_code: 'LOOP_GUARD' }]);
  });

  const failing = (error: Error): Subscription => ({
    consumer: 'failing',
    eventType: 'DIAGNOSTIC_COMPLETED',
    schemaVersion: 1,
    agentKey: 'system_diagnostic',
    chain: 'continue',
    map: () => {
      throw error;
    },
  });

  it('retries a temporary failure, then gives up and records it', async () => {
    const { runId, eventId } = await publishedRun();
    const subscriptions = [failing(new ExternalServiceError('down')), ...SUBSCRIPTIONS];
    for (let attempt = 1; attempt < MAX_EVENT_ATTEMPTS; attempt += 1) {
      await expect(route(eventId, subscriptions)).rejects.toThrow('will be retried');
    }
    // The healthy subscription was not held back, and ran once.
    expect(await tasksOf(runId)).toHaveLength(2);
    await expect(route(eventId, subscriptions)).resolves.toBeUndefined();
    expect(await consumptions(eventId)).toContainEqual({
      consumer: 'failing',
      status: 'FAILED',
      attempts: MAX_EVENT_ATTEMPTS,
    });
  });

  it('does not retry a failure that cannot succeed', async () => {
    const { eventId } = await publishedRun();
    const invalid: Subscription = {
      ...failing(new Error('unused')),
      map: () => ({ input: { message: '' }, entity: { type: 'task', id: uuidv7() } }),
    };
    await expect(route(eventId, [invalid])).resolves.toBeUndefined();
    expect(await consumptions(eventId)).toContainEqual({
      consumer: 'failing',
      status: 'FAILED',
      attempts: MAX_EVENT_ATTEMPTS,
    });
  });
});

describe('starting a chain from an event no task caused (ADR-0022)', () => {
  const starting: Subscription = {
    consumer: 'starts_chain',
    eventType: 'APPROVAL_RESOLVED',
    schemaVersion: 1,
    agentKey: agent.key,
    chain: 'start',
    map: (payload) => {
      const { approvalId } = payload as { approvalId: string };
      // Stands in for a message: the entity a chain is keyed by.
      return { input: { message: 'inbound' }, entity: { type: 'message', id: approvalId } };
    },
  };
  const continuing: Subscription = { ...starting, consumer: 'continues', chain: 'continue' };

  /** Records an event as a person, an integration or the platform would. */
  const announce = async (
    options: {
      source?: DomainEvent['source'];
      causationId?: string | null;
      approvalId?: string;
    } = {},
  ) => {
    const approvalId = options.approvalId ?? uuidv7();
    return withTenant(appDatabase.db, tenantId, (tx) =>
      appendEvent(tx, {
        tenantId,
        producer: {
          source: options.source ?? { kind: 'integration' },
          emits: ['APPROVAL_RESOLVED'],
        },
        draft: {
          eventType: 'APPROVAL_RESOLVED',
          schemaVersion: 1,
          entityRefs: [],
          payload: { approvalId, decision: 'APPROVED', taskId: uuidv7() },
        },
        correlationId: approvalId,
        causationId: options.causationId ?? null,
      }),
    );
  };

  const started = () =>
    rows<{ id: string; depth: number; created_by_kind: string; primary_entity_id: string }>(
      `select id, depth, created_by_kind, primary_entity_id from tasks
        where tenant_id = $1 and input ->> 'message' = 'inbound' order by id`,
      [tenantId],
    );

  it.each([
    ['an integration', { kind: 'integration' }],
    ['a person', { kind: 'user', userId: uuidv7() }],
    ['the platform', { kind: 'system' }],
  ] as const)('creates one root task for an event from %s', async (_label, source) => {
    const eventId = await announce({ source });
    await Promise.all([route(eventId, [starting]), route(eventId, [starting])]);

    expect(await started()).toEqual([
      expect.objectContaining({ depth: 0, created_by_kind: 'system' }),
    ]);
    expect(enqueued).toHaveLength(1);
  });

  it('starts a new chain for each entity, and only once for the same one', async () => {
    const first = uuidv7();
    for (const approvalId of [first, uuidv7(), first]) {
      await route(await announce({ approvalId }), [starting]);
    }
    expect(await started()).toHaveLength(2);
  });

  it('never starts a chain for an event an agent produced', async () => {
    const source = {
      kind: 'agent',
      agentKey: agent.key,
      agentVersion: agent.version,
      executionId: uuidv7(),
    } as const;
    await route(await announce({ source }), [starting]);
    expect(await started()).toEqual([]);
  });

  it('never starts a chain for an event a task caused', async () => {
    const { taskId } = await createRun({ message: 'cause' });
    await route(await announce({ source: { kind: 'system' }, causationId: taskId }), [starting]);
    expect(await started()).toEqual([]);
  });

  it('continues a chain only for an event a task caused', async () => {
    await route(await announce(), [continuing]);
    expect(await started()).toEqual([]);

    const { taskId } = await createRun({ message: 'cause' });
    await route(await announce({ source: { kind: 'system' }, causationId: taskId }), [continuing]);
    expect(await started()).toEqual([expect.objectContaining({ depth: 1 })]);
  });

  it('records a refusal when the target agent is disabled', async () => {
    await admin.query(
      `insert into tenant_agent_configs (tenant_id, agent_key, enabled)
       values ($1, $2, false)`,
      [tenantId, agent.key],
    );
    const eventId = await announce();
    await route(eventId, [starting]);

    expect(await started()).toEqual([]);
    expect(
      await rows('select reason_code from policy_decisions where subject_id = $1', [
        starting.consumer,
      ]),
    ).toContainEqual({ reason_code: 'TARGET_AGENT_DISABLED' });
    expect(await consumptions(eventId)).toContainEqual(
      expect.objectContaining({ consumer: 'starts_chain', status: 'PROCESSED' }),
    );
  });
});

describe('asking for a task', () => {
  const requestTask = async (
    input: { agentKey: string; inputJson: string },
    options: { callId?: string; taskId: string; executionId: string; leaseOwner: string },
  ) => {
    const gateway = new ToolGateway({
      database: workerDatabase,
      externalCommunicationEnabled: false,
      clock: Date.now,
      tasks: workerService,
    });
    return gateway.invoke(
      {
        tenantId,
        executionId: options.executionId,
        workflowRunId: null,
        rootTaskId: options.taskId,
        agent,
        lease: { taskId: options.taskId, owner: options.leaseOwner },
        signal: new AbortController().signal,
        logger,
      },
      { id: options.callId ?? 'call_1', name: toolName('tasks.request'), input },
      1,
    );
  };

  const running = async () => {
    const { runId, taskId } = await createRun({ message: 'parent' });
    const claimed = await claim(taskId);
    return {
      runId,
      taskId,
      executionId: claimed.executionId,
      leaseOwner: claimed.lease.owner,
    };
  };

  const request = {
    agentKey: 'system_diagnostic',
    inputJson: JSON.stringify({ message: 'child' }),
  };

  it('creates one follow-up per requested call', async () => {
    const parent = await running();
    const first = await requestTask(request, parent);
    const second = await requestTask(request, parent);

    expect(second).toEqual(first);
    const all = await tasksOf(parent.runId);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ parent_task_id: parent.taskId, status: 'QUEUED' });
    expect(first).toEqual({
      kind: 'result',
      content: JSON.stringify({ taskId: all[1]?.id }),
      isError: false,
    });
  });

  it('is refused for an agent outside the request list', async () => {
    const parent = await running();
    const outcome = await requestTask({ ...request, agentKey: 'outreach' }, parent);
    expect(outcome).toMatchObject({ content: 'Denied by policy: TASK_REQUEST_NOT_ALLOWED' });
    expect(await tasksOf(parent.runId)).toHaveLength(1);
  });

  it('is refused at the loop guard', async () => {
    const parent = await running();
    await admin.query('update workflow_runs set max_tasks = 1 where id = $1', [parent.runId]);
    const outcome = await requestTask(request, parent);
    expect(outcome).toMatchObject({ content: 'Denied by policy: LOOP_GUARD' });
  });

  it('limits how far a chain outside any run can fan out', async () => {
    const created = await service.createTask(
      tenantId,
      { agentKey: agent.key, input: { message: 'root' } },
      `key-${uuidv7()}`,
      actor,
    );
    const follow = (index: number) =>
      workerService.createFollowUp(
        tenantId,
        {
          parentTaskId: created.id,
          agentKey: agent.key,
          input: { message: 'child' },
          dedupeKey: `fan:${String(index)}`,
        },
        { kind: 'agent', id: agent.key },
      );
    await admin.query(
      `insert into tasks (id, tenant_id, agent_key, input, parent_task_id, root_task_id, depth,
         max_attempts, created_by_kind)
       select gen_random_uuid(), $1, $2, '{}', $3, $3, 1, 3, 'agent' from generate_series(1, $4)`,
      [tenantId, agent.key, created.id, MAX_CHAIN_TASKS - 3],
    );
    // Two places remain, however many ask at once.
    const outcomes = await Promise.allSettled([1, 2, 3, 4, 5].map(follow));

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(2);
    expect(await rows('select 1 from tasks where root_task_id = $1', [created.id])).toHaveLength(
      MAX_CHAIN_TASKS,
    );
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['input the agent rejects', '{"message":""}'],
  ])('reports %s back to the model', async (_label, inputJson) => {
    const parent = await running();
    const outcome = await requestTask({ ...request, inputJson }, parent);
    expect(outcome).toMatchObject({ kind: 'result', isError: true });
    expect(await tasksOf(parent.runId)).toHaveLength(1);
  });
});
