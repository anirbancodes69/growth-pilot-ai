import { writeFile } from 'node:fs/promises';

import type { Logger } from '@growthpilot/shared';

import { runHealthChecks, type HealthCheck } from './health.js';

export interface HeartbeatOptions {
  readonly file: string;
  readonly checks: readonly HealthCheck[];
  readonly logger: Logger;
  readonly intervalMs?: number;
}

export interface Heartbeat {
  /** Runs one beat immediately; resolves to whether the dependencies were healthy. */
  beat(): Promise<boolean>;
  stop(): void;
}

/**
 * Liveness signal for processes without an HTTP port: the file is refreshed only
 * while all dependencies are healthy, and the container health check reads its age.
 */
export function startHeartbeat(options: HeartbeatOptions): Heartbeat {
  const { file, checks, logger, intervalMs = 5_000 } = options;

  const beat = async (): Promise<boolean> => {
    const report = await runHealthChecks(checks, { logger });
    if (report.status !== 'ok') return false;
    await writeFile(file, new Date().toISOString());
    return true;
  };

  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    beat()
      .catch((error: unknown) => {
        logger.error({ err: error }, 'heartbeat failed');
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);

  return {
    beat,
    stop() {
      clearInterval(timer);
    },
  };
}
