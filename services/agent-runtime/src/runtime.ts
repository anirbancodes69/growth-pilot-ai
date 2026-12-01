import type { AgentDefinition, Subscription } from '@growthpilot/agent-sdk';
import {
  agentQueueName,
  createTaskQueue,
  EVENT_QUEUE,
  Meter,
  PRICE_BOOK,
  routeEvent,
  syncAgentDefinitions,
  TaskService,
  ToolGateway,
  type Completion,
  type EventJob,
  type PriceBook,
  type TaskJob,
} from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import { InternalError, systemClock, uuidv7, type Logger } from '@growthpilot/shared';
import { DelayedError, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';

import { TaskExecutor } from './executor.js';
import type { ModelResolver } from './models.js';

const INFRASTRUCTURE_RETRY_MS = 5_000;
/** Queue contents are input like any other: validated before use. */
const jobSchema = z.object({ tenantId: z.uuid(), taskId: z.uuid() });
const eventJobSchema = z.object({ tenantId: z.uuid(), eventId: z.uuid() });
const EVENT_CONCURRENCY = 8;

export interface RuntimeOptions {
  readonly database: Database;
  readonly redisUrl: string;
  readonly agents: readonly AgentDefinition[];
  /** Which events create which tasks. */
  readonly subscriptions: readonly Subscription[];
  /** What successful tasks write to the domain; at most one for each agent. */
  readonly completions?: readonly Completion[];
  readonly models: ModelResolver;
  /** What model calls cost; the published price list when unset. */
  readonly prices?: PriceBook;
  readonly logger: Logger;
  readonly leaseMs: number;
  readonly externalCommunicationEnabled: boolean;
  /** Agent keys to serve; every agent when unset. */
  readonly queues?: readonly string[];
  /**
   * Whether the configured models can run an agent. Tasks of one that cannot be
   * run stay queued until a runtime that can serves them. Defaults to all.
   */
  readonly canRun?: (agent: AgentDefinition) => boolean;
  readonly queuePrefix?: string;
}

export interface AgentRuntime {
  readonly workerId: string;
  readonly queues: readonly string[];
  /** Hands running tasks back and disconnects. */
  stop(): Promise<void>;
  /** Test hook: disappears without handing anything back, like a crash. */
  abandon(): Promise<void>;
}

function select(agents: readonly AgentDefinition[], keys: readonly string[] | undefined) {
  if (!keys) return agents;
  return keys.map((key) => {
    const agent = agents.find((candidate) => candidate.key === key);
    if (!agent) throw new InternalError(`AGENT_QUEUES names an unknown agent: ${key}`);
    return agent;
  });
}

function byAgent(
  completions: readonly Completion[],
  agents: readonly AgentDefinition[],
): ReadonlyMap<string, Completion> {
  const result = new Map<string, Completion>();
  for (const completion of completions) {
    const { agentKey } = completion;
    if (!agents.some((agent) => agent.key === agentKey) || result.has(agentKey)) {
      throw new InternalError(`Unknown or repeated completion for agent ${agentKey}`);
    }
    result.set(agentKey, completion);
  }
  return result;
}

/** Consumes one queue per agent and runs tasks (docs/ORCHESTRATION.md). */
export async function startRuntime(options: RuntimeOptions): Promise<AgentRuntime> {
  const { database, logger, leaseMs } = options;
  const selected = select(options.agents, options.queues);
  const serving = selected.filter(options.canRun ?? (() => true));
  const waiting = selected.filter((agent) => !serving.includes(agent)).map((agent) => agent.key);
  if (waiting.length > 0) {
    logger.warn({ agents: waiting }, 'no model is configured for these agents; their tasks wait');
  }
  const completions = byAgent(options.completions ?? [], options.agents);
  await syncAgentDefinitions(database, options.agents);

  const workerId = `runtime-${uuidv7()}`;
  // BullMQ blocking commands must be allowed to wait.
  const connection = new Redis(options.redisUrl, { maxRetriesPerRequest: null });
  const producer = new Redis(options.redisUrl, { maxRetriesPerRequest: 1 });
  for (const redis of [connection, producer]) {
    redis.on('error', (error: Error) => {
      logger.warn({ err: error }, 'redis connection error');
    });
  }
  const prefix = options.queuePrefix ? { prefix: options.queuePrefix } : {};
  const queue = createTaskQueue({ connection: producer, logger, ...prefix });
  const tasks = new TaskService({
    database,
    queue,
    agents: options.agents,
    clock: systemClock,
    logger,
  });
  const executor = new TaskExecutor({
    database,
    gateway: new ToolGateway({
      database,
      externalCommunicationEnabled: options.externalCommunicationEnabled,
      clock: systemClock,
      tasks,
    }),
    models: options.models,
    meter: new Meter({ database, prices: options.prices ?? PRICE_BOOK, logger }),
    completions,
    workerId,
    leaseMs,
    logger,
  });

  const workers: Pick<Worker, 'name' | 'close' | 'waitUntilReady'>[] = serving.map((agent) => {
    const process = async (job: Job<TaskJob>, token?: string): Promise<void> => {
      const later = async (delayMs: number): Promise<never> => {
        await job.moveToDelayed(Date.now() + delayMs, token);
        throw new DelayedError();
      };
      const data = jobSchema.safeParse(job.data);
      if (!data.success) {
        // Retrying cannot repair it; completing removes it from the queue.
        logger.error({ queue: job.queueName, jobId: job.id }, 'discarding a malformed job');
        return;
      }
      let outcome;
      try {
        outcome = await executor.execute(data.data, agent);
      } catch (error) {
        // The database or Redis is unavailable. Keep the job and try again; if
        // the task was claimed, its lease expires and it is taken over.
        logger.error({ err: error, taskId: job.data.taskId }, 'could not run task');
        return later(INFRASTRUCTURE_RETRY_MS);
      }
      if (outcome.kind === 'later') return later(outcome.delayMs);
      if (outcome.kind === 'retry') {
        try {
          await queue.enqueue({
            ...data.data,
            agentKey: agent.key,
            attempt: outcome.attempt,
            delayMs: outcome.delayMs,
          });
        } catch (error) {
          // The task stays RETRY_SCHEDULED for the reconciler (GP-1.18).
          logger.error({ err: error, taskId: job.data.taskId }, 'could not schedule retry');
        }
      }
    };
    const worker = new Worker<TaskJob>(agentQueueName(agent.key), process, {
      connection,
      ...prefix,
      concurrency: agent.concurrency.global,
      // A job whose worker disappears is offered to another after the lease period.
      lockDuration: leaseMs,
      stalledInterval: Math.max(Math.floor(leaseMs / 2), 500),
      // Attempts are limited by the task in PostgreSQL, not by the queue.
      maxStalledCount: 1_000,
    });
    worker.on('error', (error) => {
      logger.warn({ err: error, queue: worker.name }, 'queue worker error');
    });
    return worker;
  });

  const router = new Worker<EventJob>(
    EVENT_QUEUE,
    async (job) => {
      const data = eventJobSchema.safeParse(job.data);
      if (!data.success) {
        logger.error({ queue: job.queueName, jobId: job.id }, 'discarding a malformed job');
        return;
      }
      await routeEvent(
        { database, tasks, subscriptions: options.subscriptions, logger },
        data.data,
      );
    },
    { connection, ...prefix, concurrency: EVENT_CONCURRENCY },
  );
  router.on('error', (error) => {
    logger.warn({ err: error, queue: EVENT_QUEUE }, 'queue worker error');
  });
  workers.push(router);

  await Promise.all(workers.map((worker) => worker.waitUntilReady()));
  const queues = workers.map((worker) => worker.name);
  logger.info({ workerId, queues }, 'agent runtime consuming');

  const disconnect = async () => {
    await queue.close();
    connection.disconnect();
    producer.disconnect();
  };
  return {
    workerId,
    queues,
    async stop() {
      executor.stop();
      await Promise.all(workers.map((worker) => worker.close()));
      await disconnect();
    },
    async abandon() {
      await Promise.all(workers.map((worker) => worker.close(true)));
      await disconnect();
    },
  };
}
