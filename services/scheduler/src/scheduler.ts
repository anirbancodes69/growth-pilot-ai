import type { AgentDefinition } from '@growthpilot/agent-sdk';
import {
  ALERT_THRESHOLDS,
  createEventQueue,
  createTaskQueue,
  expireApprovals,
  pauseFailingAgents,
  purgeExpired,
  reapExpiredLeases,
  reconcileEvents,
  reconcileTasks,
  relayEvents,
  runDueSchedules,
  syncAgentDefinitions,
  TaskService,
  unpublishedBefore,
  type Maintenance,
} from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import { systemClock, type Logger } from '@growthpilot/shared';
import { Redis } from 'ioredis';

import { createLeadership } from './leader.js';
import { startLoop, type ScheduledJob } from './loop.js';

export interface Intervals {
  readonly relayMs: number;
  readonly electionMs: number;
  readonly reapMs: number;
  readonly reconcileMs: number;
  readonly approvalsMs: number;
  readonly schedulesMs: number;
  readonly alertsMs: number;
  readonly retentionMs: number;
}

export const DEFAULT_INTERVALS: Intervals = {
  relayMs: 500,
  electionMs: 2_000,
  reapMs: 5_000,
  reconcileMs: 10_000,
  approvalsMs: 30_000,
  schedulesMs: 5_000,
  alertsMs: 60_000,
  retentionMs: 60 * 60_000,
};

export interface SchedulerOptions {
  /** The worker role: acts on one tenant at a time. */
  readonly database: Database;
  /** The system role: finds which tenants have work. */
  readonly discovery: Database;
  /** The same role, for the connection that holds the leader lock. */
  readonly discoveryUrl: string;
  readonly redisUrl: string;
  readonly agents: readonly AgentDefinition[];
  readonly logger: Logger;
  readonly intervals?: Partial<Intervals>;
  /** How long waiting work is left alone before it is sent again. */
  readonly staleMs: number;
  /** How long after a lease expires the reaper waits for the queue to act first. */
  readonly leaseGraceMs: number;
  readonly executionStepDays: number;
  readonly queuePrefix?: string;
}

export interface Scheduler {
  isLeader(): boolean;
  stop(): Promise<void>;
}

/** Background jobs that no request triggers (docs/ORCHESTRATION.md §11). */
export async function startScheduler(options: SchedulerOptions): Promise<Scheduler> {
  const { database, discovery, logger, staleMs } = options;
  const intervals = { ...DEFAULT_INTERVALS, ...options.intervals };
  // Schedules create tasks, which refer to registered agents.
  await syncAgentDefinitions(database, options.agents);

  const redis = new Redis(options.redisUrl, { maxRetriesPerRequest: 1 });
  redis.on('error', (error: Error) => {
    logger.warn({ err: error }, 'redis connection error');
  });
  const prefix = options.queuePrefix ? { prefix: options.queuePrefix } : {};
  const taskQueue = createTaskQueue({ connection: redis, logger, ...prefix });
  const events = createEventQueue({ connection: redis, logger, ...prefix });
  const tasks = new TaskService({
    database,
    queue: taskQueue,
    agents: options.agents,
    clock: systemClock,
    logger,
  });
  const maintenance: Maintenance = { discovery, database, logger };

  const leadership = createLeadership(options.discoveryUrl, logger);
  let leading = false;
  const election: ScheduledJob = {
    name: 'leader-election',
    everyMs: intervals.electionMs,
    run: async () => {
      leading = await leadership.check();
    },
  };
  const job = (name: string, everyMs: number, run: () => Promise<unknown>): ScheduledJob => ({
    name,
    everyMs,
    // Only one instance does the work; the others stand by.
    run: async () => (leading ? run() : undefined),
  });

  const loops = [
    election,
    job('outbox-relay', intervals.relayMs, () =>
      relayEvents({ discovery, database, queue: events, logger }),
    ),
    job('lease-reaper', intervals.reapMs, () =>
      reapExpiredLeases(maintenance, tasks, { graceMs: options.leaseGraceMs }),
    ),
    job('task-reconciler', intervals.reconcileMs, () =>
      reconcileTasks(maintenance, tasks, { staleMs }),
    ),
    job('event-reconciler', intervals.reconcileMs, () =>
      reconcileEvents(maintenance, events, { staleMs }),
    ),
    job('approval-expiry', intervals.approvalsMs, () => expireApprovals(maintenance, systemClock)),
    job('schedules', intervals.schedulesMs, () => runDueSchedules(maintenance, tasks, systemClock)),
    job('alerts', intervals.alertsMs, async () => {
      await pauseFailingAgents(maintenance);
      const waiting = await unpublishedBefore(
        discovery,
        ALERT_THRESHOLDS.outboxLagMinutes * 60_000,
      );
      if (waiting > 0) logger.warn({ events: waiting }, 'events are waiting to be published');
    }),
    job('retention', intervals.retentionMs, async () => {
      const purged = await purgeExpired(discovery, {
        executionStepDays: options.executionStepDays,
      });
      if (Object.values(purged).some((count) => count > 0)) logger.info(purged, 'purged old data');
    }),
  ].map((scheduled) => startLoop(scheduled, logger));

  return {
    isLeader: () => leading,
    async stop() {
      await Promise.all(loops.map((loop) => loop.stop()));
      leading = false;
      await leadership.release();
      await taskQueue.close();
      await events.close();
      redis.disconnect();
    },
  };
}
