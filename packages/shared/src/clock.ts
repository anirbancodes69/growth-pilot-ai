/** Returns the current time in epoch milliseconds. Inject it instead of calling Date.now() directly. */
export type Clock = () => number;

export const systemClock: Clock = () => Date.now();

export interface FakeClock {
  readonly now: Clock;
  /** Moves time forward (or backward with a negative value) by `ms`. */
  advance(ms: number): void;
  set(epochMs: number): void;
}

/** Deterministic clock for tests: time only changes when the test changes it. */
export function createFakeClock(startEpochMs: number): FakeClock {
  let current = startEpochMs;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
    },
    set(epochMs) {
      current = epochMs;
    },
  };
}
