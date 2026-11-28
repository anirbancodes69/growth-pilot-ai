import { describe, expect, it } from 'vitest';

import { createFakeClock, systemClock } from './index.js';

describe('clock', () => {
  it('fake clock only moves when told to', () => {
    const clock = createFakeClock(1_000);
    expect(clock.now()).toBe(1_000);
    clock.advance(500);
    expect(clock.now()).toBe(1_500);
    clock.set(42);
    expect(clock.now()).toBe(42);
  });

  it('system clock returns the current epoch milliseconds', () => {
    const before = Date.now();
    const reading = systemClock();
    expect(reading).toBeGreaterThanOrEqual(before);
    expect(reading).toBeLessThanOrEqual(Date.now());
  });
});
