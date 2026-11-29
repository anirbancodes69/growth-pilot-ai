import type { Logger } from '@growthpilot/shared';
import { Queue, type ConnectionOptions } from 'bullmq';

/** Queue names and job IDs may not contain ":". */
export const agentQueueName = (agentKey: string): string => `agent.${agentKey}`;

/** Job payloads carry identifiers only; everything else is read from PostgreSQL. */
export interface TaskJob {
  readonly tenantId: string;
  readonly taskId: string;
}

export interface EnqueueRequest extends TaskJob {
  readonly agentKey: string;
  /** The attempt this job is for; the job ID makes a double publish harmless. */
  readonly attempt: number;
  readonly delayMs?: number;
}

export interface TaskQueue {
  enqueue(request: EnqueueRequest): Promise<void>;
  close(): Promise<void>;
}

export interface BullTaskQueueOptions {
  readonly connection: ConnectionOptions;
  /** Redis key prefix; tests use a unique one. */
  readonly prefix?: string;
  readonly logger: Logger;
  readonly timeoutMs?: number;
}

/** BullMQ is a transport only: PostgreSQL holds the truth (ADR-0005). */
export function createTaskQueue(options: BullTaskQueueOptions): TaskQueue {
  const queues = new Map<string, Queue<TaskJob>>();
  const queueFor = (agentKey: string) => {
    const name = agentQueueName(agentKey);
    let queue = queues.get(name);
    if (!queue) {
      queue = new Queue<TaskJob>(name, {
        connection: options.connection,
        ...(options.prefix ? { prefix: options.prefix } : {}),
      });
      queue.on('error', (error) => {
        options.logger.warn({ err: error, queue: name }, 'task queue error');
      });
      queues.set(name, queue);
    }
    return queue;
  };

  return {
    async enqueue({ agentKey, attempt, delayMs, tenantId, taskId }) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('timed out adding a job to the queue'));
        }, options.timeoutMs ?? 3_000);
      });
      try {
        await Promise.race([
          queueFor(agentKey).add(
            'task',
            { tenantId, taskId },
            {
              jobId: `${taskId}.${String(attempt)}`,
              removeOnComplete: true,
              removeOnFail: true,
              ...(delayMs ? { delay: delayMs } : {}),
            },
          ),
          timeout,
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      await Promise.all([...queues.values()].map((queue) => queue.close()));
    },
  };
}
