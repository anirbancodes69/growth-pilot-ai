// FR-USE-1 and FR-BUD-1: every call is recorded, and no budget is exceeded.
import {
  createFakeProvider,
  type CompletionRequest,
  type LlmProvider,
} from '@growthpilot/agent-sdk';
import { createDatabase, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { seedTenant, type SeededTenant } from '@growthpilot/db/fixtures';
import { BudgetExhaustedError, createLogger } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Meter, type MeterScope } from './metering.js';
import type { PriceBook } from './pricing.js';

const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });

/** One micro-USD per output token; input is free, so costs are easy to follow. */
const prices: PriceBook = {
  cheap: {
    source: 'VERIFIED',
    rates: { input: 0n, output: 1_000_000n, cacheWrite: 0n, cacheRead: 0n },
  },
};

const request: CompletionRequest = {
  model: 'cheap',
  effort: 'low',
  maxTokens: 100,
  system: 's',
  tools: [],
  turns: [{ type: 'user', text: 'u' }],
  outputSchema: { type: 'object' },
};

const answering = (outputTokens = 100): LlmProvider =>
  createFakeProvider(() => ({ answer: {}, usage: { inputTokens: 10, outputTokens } }));

let testDatabase: TestDatabase;
let database: Database;
let admin: pg.Client;
let tenant: SeededTenant;
let scope: MeterScope;
let meter: Meter;

beforeAll(async () => {
  testDatabase = await createTestDatabase(testStackEnv().TEST_DATABASE_ADMIN_URL);
  database = createDatabase({ connectionString: testDatabase.workerUrl });
  admin = new pg.Client({ connectionString: testDatabase.adminUrl });
  await admin.connect();
});

afterAll(async () => {
  await admin.end();
  await database.close();
  await testDatabase.drop();
});

beforeEach(async () => {
  tenant = await seedTenant(admin);
  // The fixture's own usage is not this suite's subject.
  await admin.query('delete from usage_records where tenant_id = $1', [tenant.tenantId]);
  meter = new Meter({ database, prices, logger });
  scope = {
    tenantId: tenant.tenantId,
    taskId: tenant.taskId,
    rootTaskId: tenant.taskId,
    executionId: tenant.executionId,
    workflowRunId: tenant.workflowRunId,
    agentKey: tenant.agentKey,
    executionLimitMicros: 1_000_000n,
    executionTimeoutMs: 60_000,
  };
});

const call = (llm: LlmProvider = answering(), change: Partial<MeterScope> = {}) =>
  meter.wrap(llm, { ...scope, ...change }).complete(request, new AbortController().signal);

const rows = async <T extends pg.QueryResultRow>(text: string) =>
  (await admin.query<T>(text, [tenant.tenantId])).rows;

const totals = async () => ({
  run: (await rows('select spent_micros from workflow_runs where tenant_id = $1'))[0],
  execution: (await rows('select cost_micros from agent_executions where tenant_id = $1'))[0],
  reservations: (
    await rows('select 1 from budget_reservations where tenant_id = $1 and expires_at > now()')
  ).length,
});

const budget = (statement: string, value: number) =>
  admin.query(statement, [tenant.tenantId, value]);
const runBudget = (value: number) =>
  budget('update workflow_runs set budget_micros = $2 where tenant_id = $1', value);

describe('recording usage', () => {
  it('records each kind of token with the price applied', async () => {
    await runBudget(10_000);
    await call(answering(30));

    expect(
      await rows(
        `select provider, resource, unit, quantity::int, price_per_million_micros::int as price,
                cost_micros::int as cost, price_source
           from usage_records where tenant_id = $1 order by unit`,
      ),
    ).toEqual([
      expect.objectContaining({ unit: 'input_token', quantity: 10, cost: 0 }),
      {
        provider: 'fake',
        resource: 'cheap',
        unit: 'output_token',
        quantity: 30,
        price: 1_000_000,
        cost: 30,
        price_source: 'VERIFIED',
      },
    ]);
    expect(await totals()).toEqual({
      run: { spent_micros: '30' },
      execution: { cost_micros: '30' },
      reservations: 0,
    });
  });

  it('charges every attempt of a fallback', async () => {
    await runBudget(10_000);
    const attempt = (outputTokens: number) => ({
      model: 'cheap',
      usage: { inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
    const llm: LlmProvider = {
      name: 'fake',
      complete: async (...args) => ({
        ...(await answering(5).complete(...args)),
        billing: [attempt(7), attempt(5)],
      }),
    };
    await call(llm);
    expect((await totals()).run).toEqual({ spent_micros: '12' });
  });

  it('releases the reservation when the call fails', async () => {
    await runBudget(10_000);
    const broken = createFakeProvider([new Error('boom')]);
    await expect(call(broken)).rejects.toThrow('boom');
    expect(await totals()).toMatchObject({ run: { spent_micros: '0' }, reservations: 0 });
  });
});

describe('limits', () => {
  it.each([
    ['workflow run', () => runBudget(99)],
    [
      'agent day',
      () =>
        budget('update tenant_agent_configs set daily_budget_micros = $2 where tenant_id = $1', 99),
    ],
    [
      'tenant month',
      () => budget('update tenants set monthly_budget_micros = $2 where id = $1', 99),
    ],
  ])('makes no call that the %s budget cannot cover', async (label, limit) => {
    await runBudget(10_000);
    await limit();
    const llm = createFakeProvider([]);
    const failure = await call(llm).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BudgetExhaustedError);
    expect((failure as Error).message).toContain(label);
    expect(llm.requests).toEqual([]);
  });

  it('makes no call that the agent’s own execution limit cannot cover', async () => {
    await runBudget(10_000);
    await expect(call(answering(), { executionLimitMicros: 99n })).rejects.toThrow('execution');
  });

  it('counts what was already spent', async () => {
    await runBudget(250);
    await call();
    await call();
    // 200 spent; the next call could cost 100 more.
    await expect(call()).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect((await totals()).run).toEqual({ spent_micros: '200' });
  });

  it('counts calls still in progress, however many start at once', async () => {
    await runBudget(350);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: LlmProvider = {
      name: 'fake',
      complete: async (...args) => {
        await gate;
        return answering().complete(...args);
      },
    };
    const calls = Array.from({ length: 6 }, () =>
      call(slow).then(
        () => 'made',
        (error: unknown) => (error instanceof BudgetExhaustedError ? 'refused' : 'broke'),
      ),
    );
    setTimeout(release, 300);
    const outcomes = await Promise.all(calls);

    expect(outcomes.sort()).toEqual(['made', 'made', 'made', 'refused', 'refused', 'refused']);
    expect((await totals()).run).toEqual({ spent_micros: '300' });
  });

  it('ignores a reservation left behind by a crashed process', async () => {
    await runBudget(100);
    await admin.query('update budget_reservations set amount_micros = 100 where tenant_id = $1', [
      tenant.tenantId,
    ]);
    await expect(call()).resolves.toBeDefined();
  });

  it('refuses a model that has no price', async () => {
    await runBudget(10_000);
    const llm = createFakeProvider([]);
    await expect(
      meter
        .wrap(llm, scope)
        .complete({ ...request, model: 'mystery' }, new AbortController().signal),
    ).rejects.toThrow('No price is configured');
    expect(llm.requests).toEqual([]);
  });

  it('announces each threshold once', async () => {
    await runBudget(1_000);
    for (let index = 0; index < 10; index += 1) {
      await call().catch(() => undefined);
    }
    const announced = await rows<{ payload: { thresholdPercent: number; scope: string } }>(
      `select payload from events
        where tenant_id = $1 and event_type = 'BUDGET_THRESHOLD_REACHED' order by id`,
    );
    expect(announced.map((row) => [row.payload.scope, row.payload.thresholdPercent])).toEqual([
      ['workflow_run', 80],
      ['workflow_run', 100],
    ]);
  });
});
