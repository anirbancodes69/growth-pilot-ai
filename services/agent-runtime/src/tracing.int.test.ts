// GP-1.21 acceptance: one connected trace per diagnostic run, across the queue,
// the outbox and the follow-up it creates.
import { AGENTS, SUBSCRIPTIONS } from '@growthpilot/agents';
import {
  createEventQueue,
  createTaskQueue,
  relayEvents,
  syncAgentDefinitions,
  TaskService,
  withSpan,
} from '@growthpilot/control-plane';
import { createDatabase } from '@growthpilot/db';
import { createTestDatabase } from '@growthpilot/db/testing';
import { seedTenant } from '@growthpilot/db/fixtures';
import { createLogger, uuidv7 } from '@growthpilot/shared';
import { testStackEnv, waitFor } from '@growthpilot/testing';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';

import { simulatedModels } from './models.js';
import { startRuntime } from './runtime.js';

const env = testStackEnv();
const logger = createLogger({ service: 'runtime', env: 'test', version: '0', level: 'silent' });
const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter })],
});
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
trace.setGlobalTracerProvider(provider);

describe('tracing', () => {
  const closers: (() => Promise<unknown>)[] = [];

  afterAll(async () => {
    for (const close of closers.reverse()) await close();
    await provider.shutdown();
  });

  it('joins a run and its follow-up into one trace', async () => {
    const database = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
    closers.push(() => database.drop());
    const app = createDatabase({ connectionString: database.appUrl });
    const worker = createDatabase({ connectionString: database.workerUrl });
    const system = createDatabase({ connectionString: database.systemUrl });
    const admin = new pg.Client({ connectionString: database.adminUrl });
    await admin.connect();
    closers.push(
      () => app.close(),
      () => worker.close(),
      () => system.close(),
      () => admin.end(),
    );
    const prefix = `trace:${uuidv7()}`;
    const redis = new Redis(env.TEST_REDIS_URL);
    const queue = createTaskQueue({ connection: redis, logger, prefix });
    const events = createEventQueue({ connection: redis, logger, prefix });
    closers.push(
      () => {
        redis.disconnect();
        return Promise.resolve();
      },
      () => queue.close(),
      () => events.close(),
    );
    await syncAgentDefinitions(app, AGENTS);
    const { tenantId } = await seedTenant(admin);
    await admin.query('update events set published_at = now()');
    const service = new TaskService({
      database: app,
      queue,
      agents: AGENTS,
      clock: Date.now,
      logger,
    });
    const runtime = await startRuntime({
      database: worker,
      redisUrl: env.TEST_REDIS_URL,
      agents: AGENTS,
      subscriptions: SUBSCRIPTIONS,
      models: simulatedModels,
      logger,
      leaseMs: 2_000,
      externalCommunicationEnabled: false,
      queuePrefix: prefix,
    });
    closers.push(() => runtime.stop());

    // Stands in for the API request that starts the run.
    let traceId = '';
    const run = await withSpan('test.request', {}, (span) => {
      traceId = span.spanContext().traceId;
      return service.createWorkflowRun(
        tenantId,
        {
          kind: 'diagnostic_run',
          input: { message: 'secret-marker', followUps: 1 },
          budgetMicros: '1000000',
        },
        `key-${uuidv7()}`,
        { kind: 'system', id: 'test' },
      );
    });
    await waitFor(
      async () => {
        await relayEvents({ discovery: system, database: worker, queue: events, logger });
        const current = await service.getWorkflowRun(tenantId, run.id);
        return current.tasks.length === 2 && current.status === 'SUCCEEDED';
      },
      { timeoutMs: 30_000 },
    );
    // The spans of the last execution end just after its task succeeds.
    const spans = await waitFor(() => {
      const finished = exporter
        .getFinishedSpans()
        .filter((span) => span.spanContext().traceId === traceId);
      return finished.filter((span) => span.name === 'agent.execution').length === 2 && finished;
    });

    const names = new Set(spans.map((span) => span.name));
    for (const name of [
      'agent.execution',
      'llm.call',
      'tool.invoke',
      'execution.commit',
      'outbox.publish',
      'event.route',
    ]) {
      expect(names).toContain(name);
    }
    // Connected: every span but the first has its parent in the same trace.
    const ids = new Set(spans.map((span) => span.spanContext().spanId));
    const roots = spans.filter(
      (span) => !span.parentSpanContext || !ids.has(span.parentSpanContext.spanId),
    );
    expect(roots.map((span) => span.name)).toEqual(['test.request']);
    // No content reaches the trace.
    expect(JSON.stringify(spans.map((span) => [span.name, span.attributes]))).not.toContain(
      'secret-marker',
    );
    const stored = await admin.query<{ trace_id: string }>(
      'select distinct trace_id from agent_executions where task_id = any($1::uuid[])',
      [(await service.getWorkflowRun(tenantId, run.id)).tasks.map((task) => task.id)],
    );
    expect(stored.rows).toEqual([{ trace_id: traceId }]);
  });
});
