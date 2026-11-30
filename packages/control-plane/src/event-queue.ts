import type { Logger } from '@growthpilot/shared';
import { Queue, type ConnectionOptions } from 'bullmq';

import { withTimeout } from './with-timeout.js';

export const EVENT_QUEUE = 'events';
/** Delivery attempts before an event consumption is given up. */
export const MAX_EVENT_ATTEMPTS = 10;

/** Identifiers only; the event is read from PostgreSQL. */
export interface EventJob {
  readonly tenantId: string;
  readonly eventId: string;
}

export interface EventQueue {
  publish(job: EventJob): Promise<void>;
  close(): Promise<void>;
}

export function createEventQueue(options: {
  readonly connection: ConnectionOptions;
  readonly prefix?: string;
  readonly logger: Logger;
  readonly timeoutMs?: number;
  /** First retry delay of a failed delivery; doubles each time. */
  readonly retryDelayMs?: number;
}): EventQueue {
  const queue = new Queue<EventJob>(EVENT_QUEUE, {
    connection: options.connection,
    ...(options.prefix ? { prefix: options.prefix } : {}),
  });
  queue.on('error', (error) => {
    options.logger.warn({ err: error, queue: EVENT_QUEUE }, 'event queue error');
  });
  return {
    async publish({ tenantId, eventId }) {
      await withTimeout(
        queue.add(
          'event',
          { tenantId, eventId },
          {
            jobId: eventId,
            attempts: MAX_EVENT_ATTEMPTS,
            backoff: { type: 'exponential', delay: options.retryDelayMs ?? 1_000 },
            removeOnComplete: true,
            // The failure is recorded in event_consumptions.
            removeOnFail: true,
          },
        ),
        options.timeoutMs ?? 3_000,
        'timed out adding an event to the queue',
      );
    },
    close: () => queue.close(),
  };
}
