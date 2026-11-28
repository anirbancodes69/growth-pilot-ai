import { describe, expect, it } from 'vitest';

import { runHealthChecks } from './health.js';

const passing = { name: 'a', check: () => Promise.resolve() };

describe('runHealthChecks', () => {
  it('is ok when every check passes', async () => {
    await expect(runHealthChecks([passing])).resolves.toEqual({
      status: 'ok',
      checks: { a: 'ok' },
    });
  });

  it('reports the failing check without leaking its error', async () => {
    const report = await runHealthChecks([
      passing,
      { name: 'db', check: () => Promise.reject(new Error('password=hunter2')) },
    ]);
    expect(report).toEqual({ status: 'error', checks: { a: 'ok', db: 'error' } });
    expect(JSON.stringify(report)).not.toContain('hunter2');
  });

  it('fails a check that hangs', async () => {
    const report = await runHealthChecks(
      [{ name: 'slow', check: () => new Promise<void>(() => undefined) }],
      { timeoutMs: 10 },
    );
    expect(report.status).toBe('error');
  });
});
