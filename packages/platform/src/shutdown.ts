import type { Logger } from '@growthpilot/shared';

export interface ShutdownOptions {
  readonly logger: Logger;
  /** Runs in order on the first SIGTERM/SIGINT. */
  readonly tasks: readonly (() => Promise<void> | void)[];
  readonly timeoutMs?: number;
  /** Test hooks. */
  readonly signals?: Pick<NodeJS.Process, 'once'>;
  readonly exit?: (code: number) => void;
}

export function registerShutdown(options: ShutdownOptions): void {
  const { logger, tasks, timeoutMs = 10_000 } = options;
  const signals = options.signals ?? process;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let started = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (started) return;
    started = true;
    logger.info({ signal }, 'shutting down');

    const timer = setTimeout(() => {
      logger.error({ timeoutMs }, 'shutdown timed out');
      exit(1);
    }, timeoutMs);

    let failed = false;
    for (const task of tasks) {
      try {
        await task();
      } catch (error) {
        failed = true;
        logger.error({ err: error }, 'shutdown task failed');
      }
    }
    clearTimeout(timer);
    logger.info('shutdown complete');
    exit(failed ? 1 : 0);
  };

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    signals.once(signal, () => void shutdown(signal));
  }
}
