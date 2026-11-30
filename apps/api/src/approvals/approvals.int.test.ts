// FR-APR-1 and FR-APR-2: who may decide, and what a decision does.
import { toolName } from '@growthpilot/agent-sdk';
import { simulatePaymentTool, systemDiagnosticAgent } from '@growthpilot/agents';
import { claimTask, endExecution, ToolGateway } from '@growthpilot/control-plane';
import { createLogger, uuidv7 } from '@growthpilot/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startHarness, type Harness, type Owner, type SignedIn } from '../testing/harness.js';

const agent = systemDiagnosticAgent;
const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });
const WEEK_MS = 7 * 24 * 60 * 60 * 1_000;

let harness: Harness;
let owner: Owner;
let operator: SignedIn;
let viewer: SignedIn;

beforeAll(async () => {
  harness = await startHarness();
  owner = await harness.newOwner();
  operator = await harness.addMember(owner.tenantId, 'OPERATOR');
  viewer = await harness.addMember(owner.tenantId, 'VIEWER');
});

afterAll(async () => {
  await harness.close();
});

const as = (user: SignedIn, tenantId = owner.tenantId) => harness.as(user, tenantId);

const rows = async <T extends Record<string, unknown>>(text: string, values: unknown[]) =>
  (await harness.admin.query<T>(text, values)).rows;

/** A task whose execution has asked for a payment, exactly as the runtime leaves it. */
async function requestPayment({ suspend = true } = {}) {
  const created = await as(owner)
    .post('/api/v1/tasks')
    .set('idempotency-key', `key-${uuidv7()}`)
    .send({ agentKey: agent.key, input: { message: 'pay', requestApproval: true } })
    .expect(201);
  const taskId = (created.body as { id: string }).id;
  const claim = await claimTask(harness.database, {
    tenantId: owner.tenantId,
    taskId,
    agent,
    workerId: 'test',
    leaseMs: 60_000,
  });
  if (claim.kind !== 'claimed') throw new Error(claim.kind);
  const gateway = new ToolGateway({
    database: harness.database,
    externalCommunicationEnabled: false,
    clock: harness.clock.now,
  });
  const outcome = await gateway.invoke(
    {
      tenantId: owner.tenantId,
      executionId: claim.task.executionId,
      workflowRunId: null,
      rootTaskId: taskId,
      agent,
      lease: claim.task.lease,
      signal: new AbortController().signal,
      logger,
    },
    { id: 'pay_1', name: toolName(simulatePaymentTool.key), input: { amountMicros: 5 } },
    1,
  );
  if (outcome.kind !== 'approval_required') throw new Error('no approval requested');
  const finish = () => endExecution(harness.database, claim.task, agent, { kind: 'suspended' });
  if (suspend) await finish();
  return { taskId, approvalId: outcome.approvalId, finish };
}

const taskRow = async (taskId: string) =>
  (
    await rows<{ status: string; max_attempts: number }>(
      'select status, max_attempts from tasks where id = $1',
      [taskId],
    )
  )[0];

const events = async (taskId: string) =>
  (
    await rows<{ event_type: string }>(
      'select event_type from events where causation_id = $1 order by id',
      [taskId],
    )
  ).map((row) => row.event_type);

const decide = (user: SignedIn, approvalId: string, verb: 'approve' | 'reject') =>
  as(user).post(`/api/v1/approvals/${approvalId}/${verb}`).send({ reason: 'checked' });

describe('approval inbox', () => {
  it('shows what would happen, why, and who may decide', async () => {
    const { taskId, approvalId } = await requestPayment();
    const response = await as(owner).get(`/api/v1/approvals/${approvalId}`).expect(200);
    expect(response.body).toMatchObject({
      id: approvalId,
      taskId,
      status: 'PENDING',
      agentKey: agent.key,
      agentVersion: agent.version,
      actionClass: 'FINANCIAL',
      reasonCode: 'HARD_RULE_FINANCIAL',
      action: { tool: 'diagnostic.simulate_payment', input: { amountMicros: 5 } },
      canResolve: true,
    });
    const list = await as(operator).get('/api/v1/approvals?status=PENDING').expect(200);
    expect(list.body).toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({ id: approvalId, canResolve: false }),
      ]) as unknown,
    });
    expect(await events(taskId)).toEqual(['APPROVAL_REQUESTED']);
  });

  it('pages through approvals', async () => {
    await requestPayment();
    await requestPayment();
    const first = await as(owner).get('/api/v1/approvals?limit=1').expect(200);
    const { data, nextCursor } = first.body as { data: { id: string }[]; nextCursor: string };
    const second = await as(owner)
      .get(`/api/v1/approvals?limit=1&cursor=${nextCursor}`)
      .expect(200);
    expect((second.body as { data: { id: string }[] }).data[0]?.id).not.toBe(data[0]?.id);
    await as(owner).get('/api/v1/approvals?cursor=nonsense').expect(422);
  });

  it('hides other tenants’ approvals', async () => {
    const { approvalId } = await requestPayment();
    const stranger = await harness.newOwner();
    await harness
      .as(stranger, stranger.tenantId)
      .get(`/api/v1/approvals/${approvalId}`)
      .expect(404);
    await harness
      .as(stranger, stranger.tenantId)
      .post(`/api/v1/approvals/${approvalId}/approve`)
      .send({ reason: 'x' })
      .expect(404);
  });
});

describe('deciding', () => {
  it('queues the task again when approved, without using up an attempt', async () => {
    const { taskId, approvalId } = await requestPayment();
    const before = await taskRow(taskId);
    const response = await decide(owner, approvalId, 'approve').expect(200);

    expect(response.body).toMatchObject({
      status: 'APPROVED',
      resolvedBy: owner.userId,
      decisionReason: 'checked',
      canResolve: false,
    });
    expect(await taskRow(taskId)).toEqual({
      status: 'QUEUED',
      max_attempts: (before?.max_attempts ?? 0) + 1,
    });
    expect(await events(taskId)).toEqual(['APPROVAL_REQUESTED', 'APPROVAL_RESOLVED']);
    expect(
      await rows(
        `select actor_kind, actor_id from audit_logs
          where action = 'approval.approved' and target_ref->>'id' = $1`,
        [approvalId],
      ),
    ).toEqual([{ actor_kind: 'user', actor_id: owner.userId }]);
  });

  it('cancels the task and closes the call when rejected', async () => {
    const { taskId, approvalId } = await requestPayment();
    await decide(owner, approvalId, 'reject').expect(200);
    expect(await taskRow(taskId)).toMatchObject({ status: 'CANCELLED' });
    expect(
      await rows(
        `select c.status from tool_calls c join approvals a on a.tool_call_id = c.id
          where a.id = $1`,
        [approvalId],
      ),
    ).toEqual([{ status: 'DENIED' }]);
  });

  it('is final', async () => {
    const { approvalId } = await requestPayment();
    await decide(owner, approvalId, 'approve').expect(200);
    await decide(owner, approvalId, 'reject').expect(409);
  });

  it('lets only one of two simultaneous decisions win', async () => {
    const { approvalId } = await requestPayment();
    const results = await Promise.all([
      decide(owner, approvalId, 'approve'),
      decide(owner, approvalId, 'reject'),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  });

  it.each(['approve', 'reject'] as const)(
    'lets nobody but an owner %s a financial action',
    async (verb) => {
      const { taskId, approvalId } = await requestPayment();
      const admin = await harness.addMember(owner.tenantId, 'ADMIN');
      await decide(admin, approvalId, verb).expect(403);
      await decide(operator, approvalId, verb).expect(403);
      await decide(viewer, approvalId, verb).expect(403);
      expect(await taskRow(taskId)).toMatchObject({ status: 'WAITING_APPROVAL' });
    },
  );

  it('requires a reason', async () => {
    const { approvalId } = await requestPayment();
    await as(owner).post(`/api/v1/approvals/${approvalId}/approve`).send({}).expect(422);
    await as(owner)
      .post(`/api/v1/approvals/${approvalId}/approve`)
      .send({ reason: '   ' })
      .expect(422);
  });

  it('expires instead of approving once the time has passed', async () => {
    const { taskId, approvalId } = await requestPayment();
    harness.clock.advance(WEEK_MS + 1);
    const late = await harness.signIn(owner.email);
    await decide(late, approvalId, 'approve').expect(409);
    expect(await taskRow(taskId)).toMatchObject({ status: 'CANCELLED' });
    expect(
      await rows('select status, resolved_by from approvals where id = $1', [approvalId]),
    ).toEqual([{ status: 'EXPIRED', resolved_by: null }]);
  });

  it('refuses an action that no longer matches what was requested', async () => {
    // The clock moved past the earlier sessions.
    owner = { ...owner, ...(await harness.signIn(owner.email)) };
    const { approvalId } = await requestPayment();
    await harness.admin.query(
      `update approvals set action_payload = jsonb_set(action_payload, '{input,amountMicros}', '999')
        where id = $1`,
      [approvalId],
    );
    await decide(owner, approvalId, 'approve').expect(409);
  });

  it.each([
    ['approve', 'QUEUED'],
    ['reject', 'CANCELLED'],
  ] as const)(
    'copes with a decision to %s made before the execution has paused',
    async (verb, expected) => {
      owner = { ...owner, ...(await harness.signIn(owner.email)) };
      const { taskId, approvalId, finish } = await requestPayment({ suspend: false });
      await decide(owner, approvalId, verb).expect(200);
      expect(await taskRow(taskId)).toMatchObject({ status: 'RUNNING' });
      await finish();
      expect(await taskRow(taskId)).toMatchObject({ status: expected });
    },
  );

  it('withdraws the approval when the task is cancelled', async () => {
    owner = { ...owner, ...(await harness.signIn(owner.email)) };
    const { taskId, approvalId } = await requestPayment();
    await as(owner).post(`/api/v1/tasks/${taskId}/cancel`).send({}).expect(200);
    await decide(owner, approvalId, 'approve').expect(409);
    expect(await events(taskId)).toEqual(['APPROVAL_REQUESTED', 'APPROVAL_RESOLVED']);
  });
});
