import { createLogger } from '@growthpilot/shared';
import { waitFor } from '@growthpilot/testing';
import { describe, expect, it } from 'vitest';

import { startLoop } from './loop.js';

const logger = createLogger({ service: 'scheduler', env: 'test', version: '0', level: 'silent' });

describe('startLoop', () => {
  it('never runs a job twice at once and carries on after a failure', async () => {
    let running = 0;
    let overlapped = false;
    let runs = 0;
    const loop = startLoop(
      {
        name: 'test',
        everyMs: 1,
        run: async () => {
          running += 1;
          overlapped ||= running > 1;
          await new Promise((resolve) => setTimeout(resolve, 5));
          running -= 1;
          runs += 1;
          if (runs === 1) throw new Error('first run fails');
        },
      },
      logger,
    );
    await waitFor(() => Promise.resolve(runs >= 3));
    await loop.stop();
    expect(overlapped).toBe(false);
  });

  it('waits for the run in progress when stopping, then runs no more', async () => {
    let finished = 0;
    const loop = startLoop(
      {
        name: 'test',
        everyMs: 1,
        run: async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          finished += 1;
        },
      },
      logger,
    );
    await loop.stop();
    expect(finished).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(finished).toBe(1);
  });
});
