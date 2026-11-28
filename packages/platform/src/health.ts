import type { Logger } from '@growthpilot/shared';

export interface HealthCheck {
  readonly name: string;
  /** Resolves when the dependency is usable; rejects otherwise. */
  check(): Promise<void>;
}

export interface HealthReport {
  readonly status: 'ok' | 'error';
  /** Only names and states: error details are logged, never returned to callers. */
  readonly checks: Readonly<Record<string, 'ok' | 'error'>>;
}

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`health check timed out after ${String(ms)} ms`));
    }, ms);
    promise.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export async function runHealthChecks(
  checks: readonly HealthCheck[],
  { timeoutMs = 3_000, logger }: { timeoutMs?: number; logger?: Logger } = {},
): Promise<HealthReport> {
  const entries = await Promise.all(
    checks.map(async (dependency) => {
      const { name } = dependency;
      try {
        await withTimeout(dependency.check(), timeoutMs);
        return [name, 'ok'] as const;
      } catch (error) {
        logger?.warn({ err: error, check: name }, 'health check failed');
        return [name, 'error'] as const;
      }
    }),
  );
  return {
    status: entries.every(([, state]) => state === 'ok') ? 'ok' : 'error',
    checks: Object.fromEntries(entries),
  };
}
