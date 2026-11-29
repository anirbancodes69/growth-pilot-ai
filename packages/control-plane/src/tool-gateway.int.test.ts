// SEC-AC-4 and SEC-AC-5: every tool call is decided, recorded and executed at most once.
import {
  AmbiguousSideEffectError,
  defineAgent,
  defineTool,
  promptFromText,
  toolName,
  type AgentDefinition,
  type Tool,
  type ToolCall,
} from '@growthpilot/agent-sdk';
import type { ActionClass } from '@growthpilot/contracts';
import { createDatabase, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { seedTenant, type SeededTenant } from '@growthpilot/db/fixtures';
import { createLogger, ExternalServiceError, uuidv7 } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { LeaseLostError } from './lease.js';
import { syncAgentDefinitions } from './registry.js';
import { ToolGateway, type GatewayExecution, type RiskAssessor } from './tool-gateway.js';

const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });

let executed: string[] = [];
let behaviour: () => Promise<unknown>;

const tool = (
  key: string,
  actionClass: ActionClass,
  extra: { idempotent?: boolean; timeoutMs?: number } = {},
) =>
  defineTool({
    key,
    description: key,
    input: z.strictObject({ value: z.string() }),
    output: z.object({ done: z.string() }),
    actionClass,
    ...extra,
    execute: async ({ value }) => {
      executed.push(`${key}:${value}`);
      return (await behaviour()) as { done: string };
    },
  });

const tools = {
  read: tool('test.read', 'INTERNAL_READ'),
  write: tool('test.write', 'INTERNAL_WRITE'),
  repeatable: tool('test.repeatable', 'INTERNAL_WRITE', { idempotent: true }),
  slowRead: tool('test.slow_read', 'EXTERNAL_READ', { timeoutMs: 40 }),
  slowWrite: tool('test.slow_write', 'INTERNAL_WRITE', { timeoutMs: 40 }),
  send: tool('test.send', 'EXTERNAL_COMMUNICATION'),
  pay: tool('test.pay', 'FINANCIAL'),
};

const agent: AgentDefinition = defineAgent({
  key: 'gateway_test',
  type: 'system',
  version: '1.0.0',
  name: 'Gateway test',
  description: 'test',
  objectives: ['test'],
  instructions: promptFromText('test'),
  capabilities: [],
  input: z.object({}),
  output: z.object({ ok: z.boolean() }),
  tools: Object.values(tools),
  memory: { read: [], write: [] },
  emits: [],
  mayRequest: [],
  model: { tier: 'fast', effort: 'low', maxTokensPerTurn: 100 },
  limits: { maxTurns: 3, maxToolCalls: 3, timeoutMs: 1_000, maxCostMicros: 1 },
  retry: { maxAttempts: 1, baseDelayMs: 0 },
  concurrency: { perTenant: 1, global: 1 },
});

let testDatabase: TestDatabase;
let database: Database;
let admin: pg.Client;
let tenant: SeededTenant;
let execution: GatewayExecution;
let controller: AbortController;

beforeAll(async () => {
  testDatabase = await createTestDatabase(testStackEnv().TEST_DATABASE_ADMIN_URL);
  database = createDatabase({ connectionString: testDatabase.appUrl });
  admin = new pg.Client({ connectionString: testDatabase.adminUrl });
  await admin.connect();
  await syncAgentDefinitions(database, [agent]);
});

afterAll(async () => {
  await admin.end();
  await database.close();
  await testDatabase.drop();
});

// A fresh tenant with a running, leased execution for each test.
beforeEach(async () => {
  executed = [];
  behaviour = () => Promise.resolve({ done: 'yes' });
  tenant = await seedTenant(admin);
  await admin.query(
    `update tasks set agent_key = 'gateway_test', status = 'RUNNING', lease_owner = 'me',
       lease_expires_at = now() + interval '1 minute' where id = $1`,
    [tenant.taskId],
  );
  controller = new AbortController();
  execution = {
    tenantId: tenant.tenantId,
    executionId: tenant.executionId,
    workflowRunId: tenant.workflowRunId,
    rootTaskId: tenant.taskId,
    agent,
    lease: { taskId: tenant.taskId, owner: 'me' },
    signal: controller.signal,
    logger,
  };
});

const allowContact: RiskAssessor = () =>
  Promise.resolve({
    recipient: { suppressed: false, doNotContact: false, jurisdiction: 'ALLOWED' },
    pricingException: false,
    sensitive: false,
  });

const gateway = (options: { external?: boolean; assessRisk?: RiskAssessor } = {}) =>
  new ToolGateway({
    database,
    externalCommunicationEnabled: options.external ?? false,
    clock: Date.now,
    ...(options.assessRisk ? { assessRisk: options.assessRisk } : {}),
  });

const callOf = (target: Tool, value = 'v', id = uuidv7()): ToolCall => ({
  id,
  name: toolName(target.key),
  input: { value },
});

const invoke = (call: ToolCall, options?: Parameters<typeof gateway>[0]) =>
  gateway(options).invoke(execution, call, 1);

const record = async (call: ToolCall) => {
  const result = await admin.query<{
    status: string;
    decision: string;
    reason_code: string;
    approval: string | null;
  }>(
    `select c.status, d.decision, d.reason_code, a.status as approval
       from tool_calls c
       join policy_decisions d on d.id = c.policy_decision_id
       left join approvals a on a.tool_call_id = c.id
      where c.tenant_id = $1 and c.call_id = $2`,
    [tenant.tenantId, call.id],
  );
  return result.rows[0];
};

describe('allowed calls', () => {
  it('runs the tool and records the decision and result', async () => {
    const call = callOf(tools.write);
    await expect(invoke(call)).resolves.toEqual({
      kind: 'result',
      content: '{"done":"yes"}',
      isError: false,
    });
    expect(executed).toEqual(['test.write:v']);
    expect(await record(call)).toMatchObject({
      status: 'SUCCEEDED',
      decision: 'ALLOW',
      reason_code: 'INTERNAL_ACTION',
    });
  });

  it('returns the recorded result without running again', async () => {
    const call = callOf(tools.write);
    const first = await invoke(call);
    await expect(invoke(call)).resolves.toEqual(first);
    expect(executed).toHaveLength(1);
  });

  it('runs once when the same call arrives twice at the same time', async () => {
    const call = callOf(tools.write);
    const outcomes = await Promise.allSettled([invoke(call), invoke(call)]);
    expect(executed).toHaveLength(1);
    expect(outcomes.some((outcome) => outcome.status === 'fulfilled')).toBe(true);
  });
});

describe('refused calls', () => {
  it.each<[string, () => ToolCall]>([
    ['an unknown tool', () => ({ id: 'x', name: 'shell__exec', input: {} })],
    ['invalid input', () => ({ id: 'y', name: 'test__write', input: { value: 1, extra: true } })],
  ])('never runs %s', async (_label, call) => {
    await expect(invoke(call())).resolves.toMatchObject({ isError: true });
    expect(executed).toEqual([]);
  });

  it('denies a tool the tenant switched off, and remembers the denial', async () => {
    await admin.query(
      `insert into tenant_agent_configs (tenant_id, agent_key, tool_overrides)
       values ($1, 'gateway_test', '{"disabled":["test.write"]}')`,
      [tenant.tenantId],
    );
    const call = callOf(tools.write);
    await expect(invoke(call)).resolves.toMatchObject({
      isError: true,
      content: 'Denied by policy: TOOL_DISABLED',
    });
    expect(await record(call)).toMatchObject({ status: 'DENIED', decision: 'DENY' });
    await admin.query('delete from tenant_agent_configs where tenant_id = $1', [tenant.tenantId]);
    await expect(invoke(call)).resolves.toMatchObject({ isError: true });
    expect(executed).toEqual([]);
  });

  it.each([
    ['TENANT_INACTIVE', "update tenants set status = 'SUSPENDED' where id = $1"],
    [
      'BUDGET_EXHAUSTED',
      'update workflow_runs set spent_micros = budget_micros where tenant_id = $1',
    ],
  ])('denies with %s', async (reason, statement) => {
    await admin.query(statement, [tenant.tenantId]);
    await expect(invoke(callOf(tools.read))).resolves.toMatchObject({
      content: `Denied by policy: ${reason}`,
    });
    expect(executed).toEqual([]);
  });

  it('refuses external communication while the platform switch is off', async () => {
    await expect(invoke(callOf(tools.send), { assessRisk: allowContact })).resolves.toMatchObject({
      content: 'Denied by policy: EXTERNAL_COMMUNICATION_DISABLED',
    });
  });

  it('refuses to contact anyone while recipient rules do not exist', async () => {
    await expect(invoke(callOf(tools.send), { external: true })).resolves.toMatchObject({
      content: 'Denied by policy: SUPPRESSED_RECIPIENT',
    });
    expect(executed).toEqual([]);
  });
});

describe('approval', () => {
  const resolve = (call: ToolCall, status: string) =>
    admin.query(
      `update approvals set status = $3, resolved_at = now()
        where tool_call_id = (select id from tool_calls where tenant_id = $1 and call_id = $2)`,
      [tenant.tenantId, call.id, status],
    );

  it.each([
    ['a payment', tools.pay, {}],
    ['a message at level 1', tools.send, { external: true, assessRisk: allowContact }],
  ])('pauses %s and records exactly what was asked', async (_label, target, options) => {
    const call = callOf(target, '100');
    const outcome = await invoke(call, options);
    expect(outcome).toMatchObject({ kind: 'approval_required' });
    await expect(invoke(call, options)).resolves.toEqual(outcome);
    expect(executed).toEqual([]);
    expect(await record(call)).toMatchObject({
      status: 'AWAITING_APPROVAL',
      decision: 'REQUIRE_APPROVAL',
      approval: 'PENDING',
    });
    const stored = await admin.query<{ action_payload: unknown }>(
      'select action_payload from approvals where tenant_id = $1 order by requested_at desc limit 1',
      [tenant.tenantId],
    );
    expect(stored.rows[0]?.action_payload).toEqual({ tool: target.key, input: { value: '100' } });
  });

  it('runs an approved action once', async () => {
    const call = callOf(tools.pay);
    await invoke(call);
    await resolve(call, 'APPROVED');
    await expect(invoke(call)).resolves.toMatchObject({ isError: false });
    await invoke(call);
    expect(executed).toEqual(['test.pay:v']);
  });

  it.each(['REJECTED', 'EXPIRED', 'CANCELLED'])('never runs a %s action', async (status) => {
    const call = callOf(tools.pay);
    await invoke(call);
    await resolve(call, status);
    await expect(invoke(call)).resolves.toMatchObject({
      content: `The action was not approved (${status}).`,
      isError: true,
    });
    expect(executed).toEqual([]);
  });

  it('does not let an approval cover a different action', async () => {
    const call = callOf(tools.pay, '100');
    await invoke(call);
    await resolve(call, 'APPROVED');
    await expect(invoke({ ...call, input: { value: '999999' } })).resolves.toMatchObject({
      content: 'This call ID was already used for a different action.',
    });
    expect(executed).toEqual([]);
    // The approval still covers exactly what was approved.
    await invoke(call);
    expect(executed).toEqual(['test.pay:100']);
  });

  it('does not answer a different call with a recorded result', async () => {
    const call = callOf(tools.read, 'first');
    await invoke(call);
    await expect(invoke({ ...call, input: { value: 'second' } })).resolves.toMatchObject({
      content: 'This call ID was already used for a different action.',
      isError: true,
    });
    expect(executed).toEqual(['test.read:first']);
  });

  it('still applies denials that arose after the approval', async () => {
    const call = callOf(tools.pay);
    await invoke(call);
    await resolve(call, 'APPROVED');
    await admin.query("update tenants set status = 'SUSPENDED' where id = $1", [tenant.tenantId]);
    await expect(invoke(call)).resolves.toMatchObject({
      content: 'Denied by policy: TENANT_INACTIVE',
    });
    expect(executed).toEqual([]);
  });
});

describe('interrupted and failing calls', () => {
  const leaveStarted = async (target: Tool) => {
    const call = callOf(target);
    await invoke(call);
    await admin.query(
      "update tool_calls set status = 'STARTED', output = null where tenant_id = $1 and call_id = $2",
      [tenant.tenantId, call.id],
    );
    executed = [];
    return call;
  };

  it.each([
    ['a read', tools.read],
    ['an idempotent write', tools.repeatable],
  ])('repeats %s that was interrupted', async (_label, target) => {
    const call = await leaveStarted(target);
    await expect(invoke(call)).resolves.toMatchObject({ isError: false });
    expect(executed).toHaveLength(1);
  });

  it('does not repeat an interrupted call that policy now denies', async () => {
    const call = await leaveStarted(tools.repeatable);
    await admin.query("update tenants set status = 'SUSPENDED' where id = $1", [tenant.tenantId]);
    await expect(invoke(call)).resolves.toMatchObject({
      content: 'Denied by policy: TENANT_INACTIVE',
      isError: true,
    });
    expect(executed).toEqual([]);
    expect(await record(call)).toMatchObject({ status: 'DENIED' });
  });

  it('never repeats an interrupted write whose outcome is unknown', async () => {
    const call = await leaveStarted(tools.write);
    await expect(invoke(call)).rejects.toBeInstanceOf(AmbiguousSideEffectError);
    expect(executed).toEqual([]);
    expect(await record(call)).toMatchObject({ status: 'FAILED' });
  });

  it('reports a timed-out read to the model', async () => {
    behaviour = () => new Promise(() => undefined);
    await expect(invoke(callOf(tools.slowRead))).resolves.toMatchObject({
      content: 'The tool timed out.',
      isError: true,
    });
  });

  it('stops for a person when a write times out', async () => {
    behaviour = () => new Promise(() => undefined);
    await expect(invoke(callOf(tools.slowWrite))).rejects.toBeInstanceOf(AmbiguousSideEffectError);
  });

  it.each([
    [
      'a platform error',
      new ExternalServiceError('Search is unavailable'),
      'Search is unavailable',
    ],
    ['an unexpected error', new Error('password=hunter2 at db'), 'The tool failed.'],
  ])('tells the model about %s without leaking internals', async (_label, error, content) => {
    behaviour = () => Promise.reject(error);
    await expect(invoke(callOf(tools.write))).resolves.toEqual({
      kind: 'result',
      content,
      isError: true,
    });
  });

  it('rejects output that does not match the tool’s schema', async () => {
    behaviour = () => Promise.resolve({ unexpected: true });
    await expect(invoke(callOf(tools.write))).resolves.toMatchObject({
      content: 'The tool returned an invalid result.',
    });
  });

  it('records an effect that finishes after cancellation', async () => {
    const call = callOf(tools.write);
    behaviour = () => {
      controller.abort(new Error('cancelled'));
      return Promise.resolve({ done: 'anyway' });
    };
    await expect(invoke(call)).resolves.toMatchObject({ isError: false });
    expect(await record(call)).toMatchObject({ status: 'SUCCEEDED' });
  });

  it('stops a read at once on cancellation', async () => {
    behaviour = () => {
      controller.abort(new Error('cancelled'));
      return new Promise(() => undefined);
    };
    await expect(invoke(callOf(tools.read))).rejects.toThrow('cancelled');
  });
});

describe('fencing', () => {
  it('does nothing for a worker that no longer owns the task', async () => {
    await admin.query("update tasks set lease_owner = 'someone else' where id = $1", [
      tenant.taskId,
    ]);
    const call = callOf(tools.write);
    await expect(invoke(call)).rejects.toBeInstanceOf(LeaseLostError);
    expect(executed).toEqual([]);
    expect(await record(call)).toBeUndefined();
  });
});
