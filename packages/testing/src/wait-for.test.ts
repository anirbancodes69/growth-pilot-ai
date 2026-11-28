import { describe, expect, it } from 'vitest';

import { waitFor } from './wait-for.js';

describe('waitFor', () => {
  it('resolves once the probe returns a value, including falsy values like 0', async () => {
    let calls = 0;
    await expect(waitFor(() => (++calls < 3 ? undefined : 0), { intervalMs: 1 })).resolves.toBe(0);
    expect(calls).toBe(3);
  });

  it('times out and keeps the last error as the cause', async () => {
    const failure = new Error('not ready');
    await expect(
      waitFor(
        () => {
          throw failure;
        },
        { timeoutMs: 20, intervalMs: 1 },
      ),
    ).rejects.toMatchObject({ message: 'waitFor timed out after 20 ms', cause: failure });
  });
});
