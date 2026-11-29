import { createEventQueue, relayEvents } from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import type { Logger } from '@growthpilot/shared';
import { Redis } from 'ioredis';

import { startLoop } from './loop.js';

export interface SchedulerOptions {
  /** The worker role: acts on one tenant at a time. */
  readonly database: Database;
  /** The system role: finds which tenants have work. */
  readonly discovery: Database;
  readonly redisUrl: string;
  readonly logger: Logger;
  readonly outboxPollMs: number;
  readonly queuePrefix?: string;
}

export interface Scheduler {
  stop(): Promise<void>;
}

/** Background jobs that no request triggers (docs/ORCHESTRATION.md §11). */
export function startScheduler(options: SchedulerOptions): Scheduler {
  const { database, discovery, logger } = options;
  const redis = new Redis(options.redisUrl, { maxRetriesPerRequest: 1 });
  redis.on('error', (error: Error) => {
    logger.warn({ err: error }, 'redis connection error');
  });
  const events = createEventQueue({
    connection: redis,
    logger,
    ...(options.queuePrefix ? { prefix: options.queuePrefix } : {}),
  });
  const relay = startLoop(
    {
      name: 'outbox-relay',
      everyMs: options.outboxPollMs,
      run: () => relayEvents({ discovery, database, queue: events, logger }),
    },
    logger,
  );
  return {
    async stop() {
      await relay.stop();
      await events.close();
      redis.disconnect();
    },
  };
}
