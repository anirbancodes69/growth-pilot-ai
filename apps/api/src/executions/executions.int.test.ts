// MVP criterion 10: what an execution did, through the API (docs/API_DESIGN.md §2).
import { systemDiagnosticAgent } from '@growthpilot/agents';
import { claimTask, endExecution, recordStep } from '@growthpilot/control-plane';
import {
  executionDetailResponseSchema,
  executionStepListResponseSchema,
} from '@growthpilot/contracts';
import { createDatabase, type Database } from '@growthpilot/db';
import { uuidv7 } from '@growthpilot/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startHarness, type Harness, type Owner } from '../testing/harness.js';

const agent = systemDiagnosticAgent;
const usage = { inputTokens: 120, outputTokens: 30, cacheReadTokens: 10, cacheWriteTokens: 0 };

let harness: Harness;
let worker: Database;
let owner: Owner;
let other: Owner;
let taskId: string;
let first: string;
let second: string;

const as = (user: Owner) => harness.as(user, user.tenantId);

const claim = async () => {
  const claimed = await claimTask(worker, {
    tenantId: owner.tenantId,
    taskId,
    agent,
    workerId: 'test',
    leaseMs: 60_000,
  });
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind);
  return claimed.task;
};

/** A first attempt that asks for an approval and suspends, then a second that finishes. */
beforeAll(async () => {
  harness = await startHarness();
  worker = createDatabase({ connectionString: harness.testDatabase.workerUrl });
  owner = await harness.newOwner();
  other = await harness.newOwner('Other');
  const created = await as(owner)
    .post('/api/v1/tasks')
    .set('idempotency-key', `key-${uuidv7()}`)
    .send({ agentKey: agent.key, input: { message: 'm' } })
    .expect(201);
  taskId = (created.body as { id: string }).id;

  const attempt = await claim();
  first = attempt.executionId;
  const call = { id: 'call-1', name: 'diagnostic__simulate_payment', input: { amountMicros: 5 } };
  await recordStep(worker, attempt, 0, { type: 'user', text: 'Please check' });
  await recordStep(
    worker,
    attempt,
    1,
    {
      type: 'assistant',
      content: '[{"type":"thinking","signature":"provider-private"}]',
      text: '<script>alert(1)</script>',
      toolCalls: [call],
      stopReason: 'tool_use',
      model: 'simulated-model',
      usage,
    },
    42,
  );
  const decision = uuidv7();
  const callRow = uuidv7();
  await harness.admin.query(
    `insert into policy_decisions (id, tenant_id, subject_kind, subject_id, action_class, tool_key,
       resource_ref, decision, reason_code, policy_version, effective_autonomy_level)
     values ($1, $2, 'agent', 'system_diagnostic@1', 'FINANCIAL', 'diagnostic.simulate_payment',
       $3, 'REQUIRE_APPROVAL', 'HUMAN_APPROVAL_REQUIRED', '1.0.0', 1)`,
    [decision, owner.tenantId, JSON.stringify({ taskId, executionId: first })],
  );
  await harness.admin.query(
    `insert into tool_calls (id, tenant_id, execution_id, step_no, call_id, tool_key, action_class,
       input, status, idempotency_key, policy_decision_id)
     values ($1, $2, $3, 1, 'call-1', 'diagnostic.simulate_payment', 'FINANCIAL', $4,
       'AWAITING_APPROVAL', $5, $6)`,
    [callRow, owner.tenantId, first, JSON.stringify(call.input), `${taskId}:call-1`, decision],
  );
  await harness.admin.query(
    `insert into approvals (id, tenant_id, task_id, tool_call_id, policy_decision_id, action_class,
       action_payload, payload_hash, expires_at)
     values ($1, $2, $3, $4, $5, 'FINANCIAL', '{}', 'hash', now() + interval '1 day')`,
    [uuidv7(), owner.tenantId, taskId, callRow, decision],
  );
  await endExecution(worker, attempt, agent, { kind: 'suspended' });
  await harness.admin.query(
    `update approvals set status = 'APPROVED', resolved_at = now() where task_id = $1`,
    [taskId],
  );
  await harness.admin.query(`update tasks set status = 'QUEUED' where id = $1`, [taskId]);

  const resumed = await claim();
  second = resumed.executionId;
  await recordStep(worker, resumed, 0, {
    type: 'tool_results',
    results: [{ callId: 'call-1', content: '{"simulated":true}', isError: false }],
  });
});

afterAll(async () => {
  await worker.close();
  await harness.close();
});

const detail = async (id: string) => {
  const response = await as(owner).get(`/api/v1/executions/${id}`).expect(200);
  return executionDetailResponseSchema.parse(response.body);
};

describe('GET /executions/{id}', () => {
  it('shows tokens, models, tool calls with their decision and approval', async () => {
    const execution = await detail(first);
    expect(execution).toMatchObject({
      taskId,
      agentKey: agent.key,
      agentVersion: agent.version,
      attempt: 1,
      status: 'SUSPENDED',
      models: ['simulated-model'],
      inputTokens: 120,
      outputTokens: 30,
      cacheReadTokens: 10,
      costMicros: '0',
    });
    expect(execution.toolCalls).toEqual([
      expect.objectContaining({
        callId: 'call-1',
        requestedHere: true,
        tool: 'diagnostic.simulate_payment',
        input: { amountMicros: 5 },
        approval: expect.objectContaining({ status: 'APPROVED' }) as unknown,
      }),
    ]);
    expect(execution.policyDecisions).toEqual([
      expect.objectContaining({
        id: execution.toolCalls[0]?.policyDecisionId,
        decision: 'REQUIRE_APPROVAL',
        reasonCode: 'HUMAN_APPROVAL_REQUIRED',
      }),
    ]);
  });

  it('shows a resumed attempt the call it continued', async () => {
    const execution = await detail(second);
    expect(execution.attempt).toBe(2);
    expect(execution.toolCalls).toEqual([
      expect.objectContaining({ callId: 'call-1', requestedHere: false }),
    ]);
    expect(execution.policyDecisions.map((decision) => decision.decision)).toEqual([
      'REQUIRE_APPROVAL',
    ]);
  });

  it('is readable by a viewer', async () => {
    const viewer = await harness.addMember(owner.tenantId, 'VIEWER');
    await harness.as(viewer, owner.tenantId).get(`/api/v1/executions/${first}`).expect(200);
    await harness.as(viewer, owner.tenantId).get(`/api/v1/executions/${first}/steps`).expect(200);
  });

  it('is not found for another tenant, an unknown ID and refused for a bad ID', async () => {
    await as(other).get(`/api/v1/executions/${first}`).expect(404);
    await as(other).get(`/api/v1/executions/${first}/steps`).expect(404);
    await as(owner).get(`/api/v1/executions/${uuidv7()}`).expect(404);
    await as(owner).get('/api/v1/executions/abc').expect(422);
    await harness.http().get(`/api/v1/executions/${first}`).expect(401);
  });
});

describe('GET /executions/{id}/steps', () => {
  it('returns the conversation without the provider payload', async () => {
    const response = await as(owner).get(`/api/v1/executions/${first}/steps`).expect(200);
    expect(response.text).not.toContain('provider-private');
    const { data } = executionStepListResponseSchema.parse(response.body);
    expect(data).toEqual([
      expect.objectContaining({ stepNo: 0, kind: 'SYSTEM', text: 'Please check', toolCalls: [] }),
      expect.objectContaining({
        stepNo: 1,
        kind: 'MODEL_TURN',
        // Returned as data; the console renders it as text.
        text: '<script>alert(1)</script>',
        model: 'simulated-model',
        stopReason: 'tool_use',
        tokens: 150,
        latencyMs: 42,
        toolCalls: [
          { callId: 'call-1', name: 'diagnostic__simulate_payment', input: { amountMicros: 5 } },
        ],
      }),
    ]);
  });

  it('returns tool results', async () => {
    const response = await as(owner).get(`/api/v1/executions/${second}/steps`).expect(200);
    expect(executionStepListResponseSchema.parse(response.body).data[0]).toMatchObject({
      kind: 'TOOL_RESULT',
      text: null,
      toolResults: [{ callId: 'call-1', content: '{"simulated":true}', isError: false }],
    });
  });
});
