// Test support (not part of production builds): the runtime with its database and
// queues, and the steps a person's import goes through.
import {
  createFakeProvider,
  toolName,
  type CompletionRequest,
  type FakeReply,
} from '@growthpilot/agent-sdk';
import { AGENTS, SUBSCRIPTIONS } from '@growthpilot/agents';
import type { MessageDirection } from '@growthpilot/contracts';
import {
  createEventQueue,
  createTaskQueue,
  relayEvents,
  syncAgentDefinitions,
  type EventQueue,
  type TaskQueue,
} from '@growthpilot/control-plane';
import { createDatabase, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { seedTenant, type SeededTenant } from '@growthpilot/db/fixtures';
import { addMessage, importConversation, importProspect } from '@growthpilot/pipeline';
import { createLogger, systemClock, uuidv7 } from '@growthpilot/shared';
import { testStackEnv, waitFor } from '@growthpilot/testing';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';

import { composeAgents } from '../composition.js';
import type { ModelResolver } from '../models.js';
import { startRuntime, type AgentRuntime, type RuntimeOptions } from '../runtime.js';

const env = testStackEnv();
export const logger = createLogger({
  service: 'runtime',
  env: 'test',
  version: '0',
  level: 'silent',
});
export const THREAD = toolName('conversations.get_thread');
/** A model with a price, so that calls can be metered. */
export const MODEL = 'claude-sonnet-5-5';

/** A model that reads the thread and then answers with what `answer` returns. */
export function scripted(answer: (request: CompletionRequest) => FakeReply | Error) {
  const llm = createFakeProvider((request) => {
    if (!request.turns.some((turn) => turn.type === 'tool_results')) {
      return { toolCalls: [{ name: THREAD, input: {} }] };
    }
    return answer(request);
  });
  const models: ModelResolver = () => ({ llm, model: MODEL });
  return { llm, models };
}

export const claim = (quote: string, extra: object = {}) => ({
  type: 'PROBLEM_SIGNAL',
  quote,
  directness: 'STATED',
  confidencePercent: 80,
  explanation: 'They describe a difficulty.',
  ...extra,
});

export interface TaskRow extends pg.QueryResultRow {
  id: string;
  status: string;
  attempt_count: number;
  last_error: { message: string } | null;
}

export interface ImportOptions {
  /** Messages sent before the reply, oldest first. */
  readonly earlier?: readonly { readonly direction: MessageDirection; readonly body: string }[];
}

/**
 * Sets up the stack for the tests of one file: a database for the file, and for
 * each test new queues, a new tenant and no runtime until one is started.
 */
export function useEngagementStack() {
  let testDatabase: TestDatabase;
  let appDatabase: Database;
  let workerDatabase: Database;
  let systemDatabase: Database;
  let admin: pg.Client;
  let redis: Redis;
  let queue: TaskQueue;
  let eventQueue: EventQueue;
  let prefix: string;
  let tenant: SeededTenant;
  const runtimes: AgentRuntime[] = [];

  const rows = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
    (await admin.query<T>(text, values)).rows;

  /** Marks everything so far as published, so that only what follows is relayed. */
  const forgetEvents = () =>
    admin.query('update events set published_at = now() where published_at is null');

  const newTenant = async () => {
    await forgetEvents();
    tenant = await seedTenant(admin);
    await forgetEvents();
  };

  beforeAll(async () => {
    testDatabase = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
    appDatabase = createDatabase({ connectionString: testDatabase.appUrl });
    workerDatabase = createDatabase({ connectionString: testDatabase.workerUrl });
    systemDatabase = createDatabase({ connectionString: testDatabase.systemUrl });
    admin = new pg.Client({ connectionString: testDatabase.adminUrl });
    await admin.connect();
    await syncAgentDefinitions(appDatabase, AGENTS);
  });

  afterAll(async () => {
    await admin.end();
    await Promise.all([appDatabase.close(), workerDatabase.close(), systemDatabase.close()]);
    await testDatabase.drop();
  });

  beforeEach(async () => {
    prefix = `engagement:${uuidv7()}`;
    redis = new Redis(env.TEST_REDIS_URL);
    queue = createTaskQueue({ connection: redis, logger, prefix });
    eventQueue = createEventQueue({ connection: redis, logger, prefix });
    await newTenant();
  });

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.stop()));
    await Promise.all([queue.close(), eventQueue.close()]);
    redis.disconnect();
  });

  const actor = async () => {
    const [member] = await rows<{ user_id: string }>(
      'select user_id from memberships where tenant_id = $1',
      [tenant.tenantId],
    );
    return { userId: member?.user_id ?? '' };
  };

  const tasksFor = (messageId: string) =>
    rows<TaskRow>(
      `select id, status, attempt_count, last_error from tasks
        where agent_key = 'engagement' and primary_entity_id = $1`,
      [messageId],
    );

  return {
    get tenant() {
      return tenant;
    },
    get appDatabase() {
      return appDatabase;
    },
    get workerDatabase() {
      return workerDatabase;
    },
    get queue() {
      return queue;
    },
    rows,
    actor,
    newTenant,
    forgetEvents,
    tasksFor,

    async start(options: Pick<RuntimeOptions, 'models' | 'canRun'>): Promise<AgentRuntime> {
      const runtime = await startRuntime({
        database: workerDatabase,
        redisUrl: env.TEST_REDIS_URL,
        ...composeAgents(workerDatabase),
        subscriptions: SUBSCRIPTIONS,
        logger,
        leaseMs: 2_000,
        externalCommunicationEnabled: false,
        queuePrefix: prefix,
        ...options,
      });
      runtimes.push(runtime);
      return runtime;
    },

    /** Stops a runtime a test started. */
    async stop(runtime: AgentRuntime): Promise<void> {
      await runtime.stop();
      runtimes.splice(runtimes.indexOf(runtime), 1);
    },

    relay: () =>
      relayEvents({
        discovery: systemDatabase,
        database: workerDatabase,
        queue: eventQueue,
        logger,
      }),

    /** Imports a prospect, a thread and one inbound reply, as a person would. */
    async importReply(body: string, { earlier = [] }: ImportOptions = {}) {
      const by = await actor();
      const { tenantId } = tenant;
      const unique = uuidv7();
      const prospect = await importProspect(
        appDatabase,
        tenantId,
        {
          company: { name: 'Bright Smiles' },
          contact: { fullName: 'Sam Lee', email: `${unique}@bright.example` },
        },
        `key-${unique}`,
        by,
        systemClock,
      );
      const conversation = await importConversation(
        appDatabase,
        tenantId,
        {
          prospectId: prospect.id,
          contactId: prospect.contactId,
          channel: 'EMAIL',
          externalId: unique,
        },
        by,
      );
      const add = (externalId: string, direction: MessageDirection, text: string, day: number) =>
        addMessage(
          appDatabase,
          tenantId,
          conversation.id,
          {
            externalId,
            direction,
            body: text,
            occurredAt: new Date(Date.UTC(2026, 2, day, 9)).toISOString(),
          },
          by,
          systemClock,
        );
      for (const [index, item] of earlier.entries()) {
        await add(`${unique}-earlier-${String(index)}`, item.direction, item.body, index + 1);
      }
      const send = () => add(unique, 'INBOUND', body, 20);
      const message = await send();
      return {
        conversationId: conversation.id,
        messageId: message.id,
        contactId: prospect.contactId,
        optOutDetected: message.optOutDetected,
        /** Sends the very same message again. */
        resend: send,
      };
    },

    waitForTask: (messageId: string, status: string) =>
      waitFor(
        async () => {
          const [task] = await tasksFor(messageId);
          return task?.status === status ? task : undefined;
        },
        { timeoutMs: 20_000 },
      ),

    claimsOf: (messageId: string) =>
      rows<{
        id: string;
        type: string;
        quote: string;
        quote_start: number;
        quote_end: number;
        directness: string;
        verification: string;
      }>(
        `select id, type, quote, quote_start, quote_end, directness, verification
           from evidence_claims where message_id = $1 order by quote_start, type`,
        [messageId],
      ),

    eventsOfType: (type: string) =>
      rows<{ source: { kind: string }; causation_id: string; payload: Record<string, unknown> }>(
        'select source, causation_id, payload from events where tenant_id = $1 and event_type = $2',
        [tenant.tenantId, type],
      ),

    /** Entries added by the test, not the fixture's own. */
    suppressions: () =>
      rows<{ kind: string; value: string; reason: string; source_message_id: string }>(
        `select kind, value, reason, source_message_id from suppression_list
          where tenant_id = $1 and source_message_id <> $2 order by kind`,
        [tenant.tenantId, tenant.messageId],
      ),
  };
}
