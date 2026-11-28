import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { createUuidV7Generator, isUuidV7, uuidv7, uuidV7Timestamp } from './index.js';

const FIXED_MS = Date.UTC(2026, 10, 28, 9, 30, 0, 123); // 2026-11-28T09:30:00.123Z

const zeroRandom = (bytes: Uint8Array): void => {
  bytes.fill(0);
};

const fixedClock = (ms: number) => () => ms;

/** Clock that returns the given readings in order, then repeats the last one. */
const sequenceClock = (readings: readonly number[]) => {
  let index = 0;
  return () => {
    const value = readings[Math.min(index, readings.length - 1)] ?? 0;
    index += 1;
    return value;
  };
};

const counterOf = (id: string): number => Number.parseInt(id.slice(15, 18), 16);

describe('uuidv7', () => {
  it('produces canonical lowercase UUIDv7 strings', () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isUuidV7(id)).toBe(true);
  });

  it('sets version 7 and RFC 9562 variant bits even when randomness is all ones', () => {
    const generate = createUuidV7Generator({
      now: fixedClock(FIXED_MS),
      randomFill: (bytes) => bytes.fill(0xff),
    });
    const id = generate();
    expect(id[14]).toBe('7');
    expect(['8', '9', 'a', 'b']).toContain(id[19]);
  });

  it('embeds the creation time in the first 48 bits', () => {
    const generate = createUuidV7Generator({ now: fixedClock(FIXED_MS) });
    expect(uuidV7Timestamp(generate())).toBe(FIXED_MS);
  });

  it('floors fractional clock readings to whole milliseconds', () => {
    const generate = createUuidV7Generator({ now: fixedClock(FIXED_MS + 0.9) });
    expect(uuidV7Timestamp(generate())).toBe(FIXED_MS);
  });

  it('encodes the maximum 48-bit timestamp correctly', () => {
    const max = 2 ** 48 - 1;
    const generate = createUuidV7Generator({ now: fixedClock(max), randomFill: zeroRandom });
    const id = generate();
    expect(id.startsWith('ffffffff-ffff-7')).toBe(true);
    expect(uuidV7Timestamp(id)).toBe(max);
  });

  it('is strictly increasing within one millisecond', () => {
    const generate = createUuidV7Generator({ now: fixedClock(FIXED_MS) });
    const ids = Array.from({ length: 1000 }, () => generate());
    ids.slice(1).forEach((current, index) => {
      const previous = ids[index] ?? '';
      expect(current > previous).toBe(true);
      expect(uuidV7Timestamp(current)).toBe(FIXED_MS);
    });
  });

  it('is strictly increasing across many IDs from the real clock', () => {
    const generate = createUuidV7Generator();
    const ids = Array.from({ length: 10_000 }, () => generate());
    const sorted = [...ids].sort();
    expect(sorted).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('borrows the next millisecond when the 12-bit counter overflows', () => {
    // Zero randomness seeds the counter at 0, so 4096 IDs fill 0x000..0xfff.
    const generate = createUuidV7Generator({ now: fixedClock(FIXED_MS), randomFill: zeroRandom });
    const ids = Array.from({ length: 4097 }, () => generate());
    expect(counterOf(ids[4095] ?? '')).toBe(0xfff);
    expect(uuidV7Timestamp(ids[4095] ?? '')).toBe(FIXED_MS);
    expect(counterOf(ids[4096] ?? '')).toBe(0);
    expect(uuidV7Timestamp(ids[4096] ?? '')).toBe(FIXED_MS + 1);
    expect([...ids].sort()).toEqual(ids);
  });

  it('stays monotonic when the clock moves backwards', () => {
    const generate = createUuidV7Generator({ now: sequenceClock([FIXED_MS, FIXED_MS - 5_000]) });
    const first = generate();
    const second = generate();
    expect(second > first).toBe(true);
    expect(uuidV7Timestamp(second)).toBe(FIXED_MS);
  });

  it('resumes using the real time once the clock catches up', () => {
    const generate = createUuidV7Generator({
      now: sequenceClock([FIXED_MS, FIXED_MS - 1, FIXED_MS + 10]),
    });
    generate();
    generate();
    expect(uuidV7Timestamp(generate())).toBe(FIXED_MS + 10);
  });

  it('rejects invalid clock readings', () => {
    expect(() => createUuidV7Generator({ now: fixedClock(-1) })()).toThrow(RangeError);
    expect(() => createUuidV7Generator({ now: fixedClock(Number.NaN) })()).toThrow(RangeError);
    expect(() => createUuidV7Generator({ now: fixedClock(2 ** 48) })()).toThrow(RangeError);
  });

  it('keeps separate state per generator', () => {
    const a = createUuidV7Generator({ now: fixedClock(FIXED_MS), randomFill: zeroRandom });
    const b = createUuidV7Generator({ now: fixedClock(FIXED_MS), randomFill: zeroRandom });
    expect(a()).toBe(b());
  });
});

describe('isUuidV7', () => {
  it('rejects other UUID versions, uppercase and malformed values', () => {
    expect(isUuidV7(randomUUID())).toBe(false); // v4
    expect(isUuidV7(uuidv7().toUpperCase())).toBe(false);
    expect(isUuidV7('not-a-uuid')).toBe(false);
    expect(isUuidV7('')).toBe(false);
  });
});

describe('uuidV7Timestamp', () => {
  it('throws for values that are not UUIDv7', () => {
    expect(() => uuidV7Timestamp(randomUUID())).toThrow(TypeError);
  });
});
