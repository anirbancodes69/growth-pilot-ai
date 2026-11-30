// FR-MON-2 and the automatic protection of docs/OBSERVABILITY.md §5.
import { systemDiagnosticAgent } from '@growthpilot/agents';
import {
  claimTask,
  endExecution,
  pauseFailingAgents,
  type Maintenance,
} from '@growthpilot/control-plane';
import { createDatabase, type Database } from '@growthpilot/db';
import { createLogger, ExternalServiceError, InternalError, uuidv7 } from '@growthpilot/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startHarness, type Harness, type Owner } from '../testing/harness.js';

const agent = systemDiagnosticAgent;
const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });

let harness: Harness;
let worker: Database;
let system: Database;
let maintenance: Maintenance;
let owner: Owner;

beforeAll(async () => {
  harness = await startHarness();
  worker = createDatabase({ connectionString: harness.testDatabase.workerUrl });
  system = createDatabase({ connectionString: harness.testDatabase.systemUrl });
  maintenance = { discovery: system, database: worker, logger };
});

afterAll(async () => {
  await worker.close();
  await system.close();
  await harness.close();
});

beforeEach(async () => {
  owner = await harness.newOwner();
});

const as = (user: Owner) => harness.as(user, user.tenantId);

const createTask = async () => {
  const response = await as(owner)
    .post('/api/v1/tasks')
    .set('idempotency-key', `key-${uuidv7()}`)
    .send({ agentKey: agent.key, input: { message: 'm' } })
    .expect(201);
  return (response.body as { id: string }).id;
};

const claim = (taskId: string) =>
  claimTask(worker, {
    tenantId: owner.tenantId,
    taskId,
    agent,
    workerId: 'test',
    leaseMs: 60_000,
  });

/** One finished attempt, ended as the runtime would end it. */
async function attempt(ending: 'ok' | 'failed' | 'released') {
  const claimed = await claim(await createTask());
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind);
  await endExecution(
    worker,
    claimed.task,
    agent,
    ending === 'ok'
      ? { kind: 'succeeded', output: { echoed: [], completed: true } }
      : ending === 'released'
        ? { kind: 'released' }
        : { kind: 'failed', error: new InternalError('broken') },
  );
}

const attempts = async (...endings: Parameters<typeof attempt>[0][]) => {
  for (const ending of endings) await attempt(ending);
};

interface Health {
  agents: {
    agentKey: string;
    pausedAt: string | null;
    pausedReason: string | null;
    executions: Record<string, unknown>;
    tasks: { status: string; count: number }[];
  }[];
  alerts: { rule: string; agentKey: string | null }[];
}

const health = async (user: Owner = owner) => {
  const response = await as(user).get('/api/v1/monitoring/agents').expect(200);
  return response.body as Health;
};
const diagnostic = async () =>
  (await health()).agents.find((entry) => entry.agentKey === agent.key);

describe('agent health', () => {
  it('reports outcomes, durations and failures per agent', async () => {
    await attempts('ok', 'ok', 'ok', 'failed', 'released');
    const entry = await diagnostic();

    expect(entry?.executions).toMatchObject({
      finished: 4,
      succeeded: 3,
      failed: 1,
      failureRate: 0.25,
      costMicros: '0',
      p50Ms: expect.any(Number) as number,
      p95Ms: expect.any(Number) as number,
    });
    expect(entry?.tasks).toEqual(
      expect.arrayContaining([
        { status: 'SUCCEEDED', count: 3 },
        { status: 'FAILED', count: 1 },
        { status: 'QUEUED', count: 1 },
      ]),
    );
  });

  it('is empty, not wrong, before anything has run', async () => {
    const entry = await diagnostic();
    expect(entry?.executions).toMatchObject({ finished: 0, failureRate: null, p50Ms: null });
  });

  it('shows a tenant only its own numbers', async () => {
    await attempts('failed');
    const other = await harness.newOwner();
    const theirs = await health(other);
    expect(theirs.alerts).toEqual([]);
    expect(theirs.agents[0]?.executions).toMatchObject({ finished: 0 });
  });

  it('raises alerts for stuck work', async () => {
    const taskId = await createTask();
    await harness.admin.query(
      "update tasks set updated_at = now() - interval '20 minutes' where id = $1",
      [taskId],
    );
    await harness.admin.query(
      `insert into events (id, tenant_id, event_type, schema_version, source, correlation_id,
         entity_refs, payload, occurred_at)
       values ($1, $2, 'FIXTURE', 1, '{"kind":"system"}', $1, '[]', '{}',
         now() - interval '5 minutes')`,
      [uuidv7(), owner.tenantId],
    );
    expect((await health()).alerts.map((alert) => alert.rule)).toEqual(['queue_age', 'outbox_lag']);

    const queues = await as(owner).get('/api/v1/monitoring/queues').expect(200);
    // Every registered agent has a queue; only this one has work waiting.
    expect(queues.body).toMatchObject({
      queues: [
        { agentKey: 'engagement', queued: 0 },
        { agentKey: agent.key, queued: 1, running: 0, deadLettered: 0 },
      ],
      events: { unpublished: 1 },
    });
    const waiting = (
      queues.body as { queues: { agentKey: string; oldestQueuedSeconds: number | null }[] }
    ).queues.find((queue) => queue.agentKey === agent.key);
    expect(waiting?.oldestQueuedSeconds).toBeGreaterThan(1_100);
  });

  it('may be read by any member, within limits on the period', async () => {
    const viewer = await harness.addMember(owner.tenantId, 'VIEWER');
    await harness.as(viewer, owner.tenantId).get('/api/v1/monitoring/agents').expect(200);
    await as(owner).get('/api/v1/monitoring/agents?windowMinutes=1').expect(422);
    await harness.http().get('/api/v1/monitoring/queues').expect(401);
  });
});

describe('automatic pause', () => {
  const pause = () => pauseFailingAgents(maintenance);

  it('pauses an agent when more than a fifth of enough executions failed', async () => {
    await attempts('ok', 'ok', 'ok', 'failed');
    await pause();
    // Only four executions: too few to judge.
    expect((await diagnostic())?.pausedAt).toBeNull();

    await attempts('failed');
    expect(await pause()).toBe(1);
    expect(await diagnostic()).toMatchObject({
      pausedAt: expect.any(String) as string,
      pausedReason: 'Paused automatically: 2 of 5 recent executions failed',
    });
    expect((await health()).alerts).toContainEqual(
      expect.objectContaining({ rule: 'failure_rate', agentKey: agent.key }),
    );
    expect(await pause()).toBe(0);
  });

  it('leaves a healthy agent running, and ignores work handed back on shutdown', async () => {
    await attempts('ok', 'ok', 'ok', 'ok', 'failed', 'released', 'released', 'released');
    await pause();
    expect((await diagnostic())?.pausedAt).toBeNull();
  });

  it('holds tasks while paused and releases them when resumed', async () => {
    const waiting = await createTask();
    await as(owner).patch(`/api/v1/agents/${agent.key}/config`).send({ paused: true }).expect(200);
    expect(await claim(waiting)).toEqual({ kind: 'later', delayMs: 30_000 });

    const resumed = await as(owner)
      .patch(`/api/v1/agents/${agent.key}/config`)
      .send({ paused: false })
      .expect(200);
    expect(resumed.body).toMatchObject({ config: { pausedAt: null, pausedReason: null } });
    expect((await claim(waiting)).kind).toBe('claimed');
  });

  it('does not count failures from before a resumption', async () => {
    await attempts('failed', 'failed', 'ok', 'ok', 'ok');
    expect(await pause()).toBeGreaterThanOrEqual(1);
    await as(owner).patch(`/api/v1/agents/${agent.key}/config`).send({ paused: false }).expect(200);
    await pause();
    expect((await diagnostic())?.pausedAt).toBeNull();
  });

  it('is retried safely when a task failed for a passing reason', async () => {
    const claimed = await claim(await createTask());
    if (claimed.kind !== 'claimed') throw new Error(claimed.kind);
    await endExecution(worker, claimed.task, agent, {
      kind: 'failed',
      error: new ExternalServiceError('down'),
    });
    expect((await diagnostic())?.executions).toMatchObject({ failed: 1 });
  });
});
