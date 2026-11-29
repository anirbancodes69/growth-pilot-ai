import type { Logger } from '@growthpilot/shared';

export interface ScheduledJob {
  readonly name: string;
  readonly everyMs: number;
  readonly run: () => Promise<unknown>;
}

export interface Loop {
  /** Stops scheduling and waits for the run in progress. */
  stop(): Promise<void>;
}

/**
 * Runs a job repeatedly, never overlapping with itself. The interval is measured
 * from the end of one run. A failure is logged and the next run goes ahead.
 */
export function startLoop(job: ScheduledJob, logger: Logger): Loop {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> = Promise.resolve();

  const tick = () => {
    current = (async () => {
      try {
        await job.run();
      } catch (error) {
        logger.error({ err: error, job: job.name }, 'scheduled job failed');
      }
      if (!stopped) timer = setTimeout(tick, job.everyMs);
    })();
  };
  tick();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await current;
    },
  };
}
