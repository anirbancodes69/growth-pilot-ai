import { ROLES } from '@growthpilot/contracts';
import { agentQueueName, MAX_TASK_DEPTH, TaskService } from '@growthpilot/control-plane';
import { createLogger, uuidv7 } from '@growthpilot/shared';
import { Queue } from 'bullmq';
import { AGENTS } from '@growthpilot/agents';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startHarness, type Harness, type Owner } from '../testing/harness.js';
import { TASK_SERVICE } from '../tokens.js';

let harness: Harness;
let owner: Owner;
let queue: Queue;

beforeAll(async () => {
  harness = await startHarness();
  owner = await harness.newOwner();
  queue = new Queue(agentQueueName('system_diagnostic'), {
    connection: harness.queueConnection,
    prefix: harness.keyPrefix,
  });
});

afterAll(async () => {
  await queue.close();
  await harness.close();
});

interface Task {
  id: string;
  status: string;
}
interface Run {
  id: string;
  status: string;
  tasks: Task[];
}

const key = () => `test-${uuidv7()}`;
const newTask = { agentKey: 'system_diagnostic', input: { message: 'hello' } };
const newRun = { kind: 'diagnostic_run', input: { message: 'hello' }, budgetMicros: '1000000' };

const post = (user: Owner, path: string, body?: object, idempotencyKey: string = key()) =>
  harness.as(user, user.tenantId).post(path).set('Idempotency-Key', idempotencyKey).send(body);

const createTask = async (user = owner, body: object = newTask) =>
  (await post(user, '/api/v1/tasks', body).expect(201)).body as Task;
const createRun = async (user = owner, body: object = newRun) =>
  (await post(user, '/api/v1/workflow-runs', body).expect(201)).body as Run;
const getTask = async (id: string, user = owner) =>
  (await harness.as(user, user.tenantId).get(`/api/v1/tasks/${id}`).expect(200)).body as Record<
    string,
    unknown
  >;
const getRun = async (id: string, user = owner) =>
  (await harness.as(user, user.tenantId).get(`/api/v1/workflow-runs/${id}`).expect(200))
    .body as Run;

const setStatus = (id: string, status: string, extra = '') =>
  harness.admin.query(`update tasks set status = $2 ${extra} where id = $1`, [id, status]);

const countTasks = async (tenantId: string) => {
  const result = await harness.admin.query<{ n: string }>(
    'select count(*) as n from tasks where tenant_id = $1',
    [tenantId],
  );
  return Number(result.rows[0]?.n);
};

describe('starting a workflow run (PRD §5 criterion 4)', () => {
  it('creates the run and its first task and queues it', async () => {
    const run = await createRun();
    expect(run).toMatchObject({
      status: 'PENDING',
      kind: 'diagnostic_run',
      budgetMicros: '1000000',
      spentMicros: '0',
      tasks: [{ agentKey: 'system_diagnostic' }],
    });
    const [task] = run.tasks;
    const detail = await getTask(task?.id ?? '');
    expect(detail).toMatchObject({
      status: 'QUEUED',
      attemptCount: 0,
      maxAttempts: 3,
      // Defaults from the agent's input schema are applied and stored.
      input: { message: 'hello', steps: 1, delayMs: 0, fail: 'none', requestApproval: false },
      executions: [],
    });
    const job = await queue.getJob(`${task?.id ?? ''}.1`);
    // The job carries identifiers only.
    expect(job?.data).toEqual({ tenantId: owner.tenantId, taskId: task?.id });
  });

  it.each([
    ['an unknown kind', { ...newRun, kind: 'nope' }, 'kind'],
    ['a prototype property as kind', { ...newRun, kind: 'constructor' }, 'kind'],
    ['invalid agent input', { ...newRun, input: { message: '' } }, 'input.message'],
    ['unknown input fields', { ...newRun, input: { message: 'x', extra: 1 } }, 'input'],
    ['no budget', { kind: 'diagnostic_run', input: { message: 'x' } }, 'budgetMicros'],
  ])('rejects %s and creates nothing', async (_label, body, path) => {
    const mine = await harness.newOwner();
    const response = await post(mine, '/api/v1/workflow-runs', body).expect(422);
    expect(response.body).toMatchObject({ errors: [{ path }] });
    const runs = await harness.admin.query('select 1 from workflow_runs where tenant_id = $1', [
      mine.tenantId,
    ]);
    expect(runs.rowCount).toBe(0);
  });
});

describe('idempotency', () => {
  it('returns the first result for a repeated key without creating again', async () => {
    const mine = await harness.newOwner();
    const idempotencyKey = key();
    const first = await post(mine, '/api/v1/tasks', newTask, idempotencyKey).expect(201);
    const again = await post(mine, '/api/v1/tasks', newTask, idempotencyKey).expect(201);
    expect(again.body).toEqual(first.body);
    expect(await countTasks(mine.tenantId)).toBe(1);
  });

  it('creates once when duplicates arrive together', async () => {
    const mine = await harness.newOwner();
    const idempotencyKey = key();
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => post(mine, '/api/v1/workflow-runs', newRun, idempotencyKey)),
    );
    expect(responses.map((response) => response.status)).toEqual(Array(8).fill(201));
    expect(new Set(responses.map((response) => (response.body as Run).id)).size).toBe(1);
    expect(await countTasks(mine.tenantId)).toBe(1);
  });

  it('refuses a key reused for a different request', async () => {
    const idempotencyKey = key();
    await post(owner, '/api/v1/tasks', newTask, idempotencyKey).expect(201);
    const response = await post(
      owner,
      '/api/v1/tasks',
      { ...newTask, input: { message: 'other' } },
      idempotencyKey,
    ).expect(422);
    expect(response.body).toMatchObject({ code: 'IDEMPOTENCY_MISMATCH' });
    // The same key on another endpoint is also a different request.
    await post(owner, '/api/v1/workflow-runs', newRun, idempotencyKey).expect(422);
  });

  it('keeps keys separate per tenant and releases them after a failure', async () => {
    const other = await harness.newOwner();
    const idempotencyKey = key();
    await post(owner, '/api/v1/tasks', newTask, idempotencyKey).expect(201);
    await post(other, '/api/v1/tasks', newTask, idempotencyKey).expect(201);

    const retried = key();
    await post(owner, '/api/v1/tasks', { ...newTask, input: {} }, retried).expect(422);
    await post(owner, '/api/v1/tasks', newTask, retried).expect(201);
  });

  it('expires keys after a day', async () => {
    const idempotencyKey = key();
    const first = await post(owner, '/api/v1/tasks', newTask, idempotencyKey).expect(201);
    await harness.admin.query(
      "update idempotency_keys set expires_at = now() - interval '1 minute' where key = $1",
      [idempotencyKey],
    );
    const second = await post(owner, '/api/v1/tasks', newTask, idempotencyKey).expect(201);
    expect((second.body as Task).id).not.toBe((first.body as Task).id);
  });

  it.each([undefined, 'short', 'has spaces in it', 'x'.repeat(201)])(
    'requires a well-formed key (%j)',
    async (value) => {
      const call = harness.as(owner, owner.tenantId).post('/api/v1/tasks').send(newTask);
      if (value !== undefined) void call.set('Idempotency-Key', value);
      await call.expect(422);
    },
  );
});

describe('task guards', () => {
  it('refuses a duplicate dedupe key', async () => {
    await createTask(owner, { ...newTask, dedupeKey: 'only-once' });
    await post(owner, '/api/v1/tasks', { ...newTask, dedupeKey: 'only-once' }).expect(409);
  });

  it('refuses a disabled agent', async () => {
    const mine = await harness.newOwner();
    await harness
      .as(mine, mine.tenantId)
      .patch('/api/v1/agents/system_diagnostic/config')
      .send({ enabled: false })
      .expect(200);
    await post(mine, '/api/v1/tasks', newTask).expect(409);
    await post(mine, '/api/v1/workflow-runs', newRun).expect(409);
  });

  it('enforces the run task limit, also under concurrency', async () => {
    const run = await createRun(owner, { ...newRun, maxTasks: 3 });
    const statuses = await Promise.all(
      Array.from({ length: 6 }, () =>
        post(owner, '/api/v1/tasks', { ...newTask, workflowRunId: run.id }).then((r) => r.status),
      ),
    );
    expect(statuses.filter((status) => status === 201)).toHaveLength(2);
    expect(statuses.filter((status) => status === 409)).toHaveLength(4);
  });

  it('stops task chains at the maximum depth', async () => {
    const service = harness.app.get<TaskService>(TASK_SERVICE);
    const actor = { kind: 'agent', id: 'system_diagnostic' } as const;
    let parent = await createTask();
    for (let depth = 1; depth <= MAX_TASK_DEPTH; depth += 1) {
      parent = await service.createTask(
        owner.tenantId,
        { ...newTask, parentTaskId: parent.id },
        key(),
        actor,
      );
    }
    await expect(
      service.createTask(owner.tenantId, { ...newTask, parentTaskId: parent.id }, key(), actor),
    ).rejects.toThrow(/too deep/);
  });

  it('cannot attach a task to another tenant’s run or parent', async () => {
    const other = await harness.newOwner();
    const run = await createRun(other);
    await post(owner, '/api/v1/tasks', { ...newTask, workflowRunId: run.id }).expect(404);
    const service = harness.app.get<TaskService>(TASK_SERVICE);
    await expect(
      service.createTask(
        owner.tenantId,
        { ...newTask, parentTaskId: run.tasks[0]?.id ?? '' },
        key(),
        { kind: 'system', id: 'test' },
      ),
    ).rejects.toThrow('Parent task not found');
  });
});

describe('cancel', () => {
  it('cancels a waiting task and finishes its run', async () => {
    const run = await createRun();
    const taskId = run.tasks[0]?.id ?? '';
    const response = await post(owner, `/api/v1/tasks/${taskId}/cancel`).expect(200);
    expect(response.body).toMatchObject({ status: 'CANCELLED', cancelRequested: true });
    expect(await getRun(run.id)).toMatchObject({ status: 'CANCELLED' });
    await post(owner, `/api/v1/tasks/${taskId}/cancel`).expect(409);
  });

  it('only asks a running task to stop', async () => {
    const task = await createTask();
    await setStatus(task.id, 'RUNNING', ", lease_owner = 'w', lease_expires_at = now()");
    const response = await post(owner, `/api/v1/tasks/${task.id}/cancel`).expect(200);
    expect(response.body).toMatchObject({ status: 'RUNNING', cancelRequested: true });
  });

  it('cancels the tasks a task created', async () => {
    const service = harness.app.get<TaskService>(TASK_SERVICE);
    const actor = { kind: 'system', id: 'test' } as const;
    const parent = await createTask();
    const child = await service.createTask(
      owner.tenantId,
      { ...newTask, parentTaskId: parent.id },
      key(),
      actor,
    );
    const grandchild = await service.createTask(
      owner.tenantId,
      { ...newTask, parentTaskId: child.id },
      key(),
      actor,
    );
    const unrelated = await createTask();
    await post(owner, `/api/v1/tasks/${parent.id}/cancel`).expect(200);
    expect((await getTask(child.id))['status']).toBe('CANCELLED');
    expect((await getTask(grandchild.id))['status']).toBe('CANCELLED');
    expect((await getTask(unrelated.id))['status']).toBe('QUEUED');
  });

  it('cancels a whole run, which then accepts no new tasks', async () => {
    const run = await createRun();
    await createTask(owner, { ...newTask, workflowRunId: run.id });
    const response = await post(owner, `/api/v1/workflow-runs/${run.id}/cancel`).expect(200);
    expect(response.body).toMatchObject({
      status: 'CANCELLED',
      tasks: [{ status: 'CANCELLED' }, { status: 'CANCELLED' }],
    });
    await post(owner, '/api/v1/tasks', { ...newTask, workflowRunId: run.id }).expect(409);
    await post(owner, `/api/v1/workflow-runs/${run.id}/cancel`).expect(409);
  });
});

describe('manual retry', () => {
  it.each(['FAILED', 'DEAD_LETTERED'])('re-queues a %s task with new attempts', async (status) => {
    const run = await createRun();
    const taskId = run.tasks[0]?.id ?? '';
    await setStatus(
      taskId,
      status,
      ', attempt_count = 3, last_error = \'{"name":"X","message":"m","retryable":false}\'',
    );
    const response = await post(owner, `/api/v1/tasks/${taskId}/retry`).expect(200);
    expect(response.body).toMatchObject({
      status: 'QUEUED',
      attemptCount: 3,
      maxAttempts: 6,
      lastError: null,
    });
    expect(await queue.getJob(`${taskId}.4`)).toBeDefined();
    expect((await getRun(run.id)).status).toBe('RUNNING');
  });

  it.each(['QUEUED', 'SUCCEEDED', 'CANCELLED'])('refuses a %s task', async (status) => {
    const task = await createTask();
    await setStatus(task.id, status);
    await post(owner, `/api/v1/tasks/${task.id}/retry`).expect(409);
  });

  it('lets only one of two simultaneous retries win', async () => {
    const task = await createTask();
    await setStatus(task.id, 'FAILED', ', attempt_count = 1');
    const statuses = await Promise.all(
      [1, 2, 3, 4].map(() =>
        post(owner, `/api/v1/tasks/${task.id}/retry`).then((response) => response.status),
      ),
    );
    expect(statuses.sort()).toEqual([200, 409, 409, 409]);
  });
});

describe('reading', () => {
  it('pages through tasks, newest first, with filters', async () => {
    const mine = await harness.newOwner();
    const created = [];
    for (let i = 0; i < 5; i += 1) created.push((await createTask(mine)).id);
    const client = harness.as(mine, mine.tenantId);
    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const response: { body: { data: Task[]; nextCursor: string | null } } = await client
        .get(`/api/v1/tasks?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
        .expect(200);
      seen.push(...response.body.data.map((task) => task.id));
      cursor = response.body.nextCursor;
    }
    expect(seen).toEqual([...created].reverse());
    const filtered = await client.get('/api/v1/tasks?status=CANCELLED').expect(200);
    expect(filtered.body).toEqual({ data: [], nextCursor: null });
  });

  it.each(['limit=0', 'limit=500', 'cursor=junk', 'status=NOPE', 'tenantId=x'])(
    'rejects the query %s',
    async (query) => {
      await harness.as(owner, owner.tenantId).get(`/api/v1/tasks?${query}`).expect(422);
    },
  );

  it('hides other tenants’ tasks and runs', async () => {
    const other = await harness.newOwner();
    const run = await createRun(other);
    const taskId = run.tasks[0]?.id ?? '';
    const client = harness.as(owner, owner.tenantId);
    await client.get(`/api/v1/tasks/${taskId}`).expect(404);
    await client.get(`/api/v1/workflow-runs/${run.id}`).expect(404);
    await post(owner, `/api/v1/tasks/${taskId}/cancel`).expect(404);
    await post(owner, `/api/v1/tasks/${taskId}/retry`).expect(404);
    await post(owner, `/api/v1/workflow-runs/${run.id}/cancel`).expect(404);
    const list = await client.get('/api/v1/tasks?limit=200').expect(200);
    expect(JSON.stringify(list.body)).not.toContain(taskId);
  });

  it.each(ROLES)('applies the role matrix to %s', async (role) => {
    const member = await harness.addMember(owner.tenantId, role);
    const client = harness.as(member, owner.tenantId);
    await client.get('/api/v1/tasks').expect(200);
    await client.get('/api/v1/workflow-runs').expect(200);
    await client
      .post('/api/v1/tasks')
      .set('Idempotency-Key', key())
      .send(newTask)
      .expect(role === 'VIEWER' ? 403 : 201);
  });
});

describe('queue outage', () => {
  it('still accepts the task, which stays QUEUED for reconciliation', async () => {
    const broken = new TaskService({
      database: harness.database,
      queue: {
        enqueue: () => Promise.reject(new Error('redis down')),
        close: () => Promise.resolve(),
      },
      agents: AGENTS,
      clock: harness.clock.now,
      logger: createLogger({ service: 'api', env: 'test', version: '0', level: 'silent' }),
    });
    const task = await broken.createTask(owner.tenantId, newTask, key(), {
      kind: 'user',
      id: owner.userId,
    });
    expect((await getTask(task.id))['status']).toBe('QUEUED');
  });
});

describe('NUL characters (SR-17)', () => {
  it.each([
    ['a task input value', '/api/v1/tasks', { ...newTask, input: { message: 'a\u0000b' } }],
    ['a property name', '/api/v1/tasks', { ...newTask, input: { 'a\u0000': 'b' } }],
    ['a run input', '/api/v1/workflow-runs', { ...newRun, input: { message: '\u0000' } }],
    ['a dedupe key', '/api/v1/tasks', { ...newTask, dedupeKey: 'k\u0000' }],
  ])('are refused in %s', async (_name, path, body) => {
    const response = await post(owner, path, body).expect(422);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_ERROR',
      errors: [{ message: 'Must not contain the NUL character' }],
    });
  });
});

describe('diagnostic agents switched off (SR-14)', () => {
  let closed: Harness;

  beforeAll(async () => {
    closed = await startHarness({}, { systemAgentsEnabled: false });
  });

  afterAll(async () => {
    await closed.close();
  });

  it('refuses people who start or retry one, and creates nothing', async () => {
    const user = await closed.newOwner();
    const send = (path: string, body?: object) =>
      closed.as(user, user.tenantId).post(path).set('Idempotency-Key', key()).send(body);
    for (const [path, body] of [
      ['/api/v1/tasks', newTask],
      ['/api/v1/workflow-runs', newRun],
    ] as const) {
      const response = await send(path, body).expect(403);
      expect(response.body).toMatchObject({
        detail: 'Diagnostic agents are switched off in this environment',
      });
    }
    const counts = await closed.admin.query<{ tasks: number; runs: number }>(
      `select (select count(*) from tasks)::int as tasks,
              (select count(*) from workflow_runs)::int as runs`,
    );
    expect(counts.rows).toEqual([{ tasks: 0, runs: 0 }]);
    // The registry still lists the agent.
    await closed.as(user, user.tenantId).get('/api/v1/agents').expect(200);
  });
});

describe('deeply nested input', () => {
  it.each([
    ['/api/v1/tasks', '{"agentKey":"system_diagnostic","input":{"message":DEEP}}'],
    ['/api/v1/workflow-runs', '{"kind":"diagnostic_run","input":{"a":DEEP},"budgetMicros":"1"}'],
  ])('is a validation error, not a server error, for %s', async (path, template) => {
    // Within the body limit, and deep enough to overflow a recursive walk.
    const deep = '['.repeat(45_000) + ']'.repeat(45_000);
    const response = await harness
      .as(owner, owner.tenantId)
      .post(path)
      .set('Idempotency-Key', key())
      .set('content-type', 'application/json')
      .send(template.replace('DEEP', deep))
      .expect(422);
    expect(response.body).toMatchObject({ errors: [{ message: 'Is nested too deeply' }] });
  });
});
