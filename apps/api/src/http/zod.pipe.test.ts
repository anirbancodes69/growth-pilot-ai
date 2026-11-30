import { describe, expect, it } from 'vitest';

import { findNul } from './zod.pipe.js';

const NUL = String.fromCharCode(0);

describe('findNul', () => {
  it('finds nothing in ordinary values', () => {
    for (const value of [undefined, null, 1, true, '', 'a', [], {}, { a: ['b', { c: 'd' }] }]) {
      expect(findNul(value)).toBeUndefined();
    }
    // The six characters "backslash u 0000" are ordinary text.
    expect(findNul({ a: '\\u0000' })).toBeUndefined();
  });

  it('names where a NUL character is', () => {
    expect(findNul(NUL)).toBe('');
    expect(findNul({ a: ['b', { c: `d${NUL}` }] })).toBe('a.1.c');
    expect(findNul({ a: { [`b${NUL}`]: 1 } })).toBe('a');
  });

  it('copes with very deep input and keeps the path short', () => {
    let value: unknown = NUL;
    for (let depth = 0; depth < 100_000; depth += 1) value = [value];
    expect(findNul(value)?.length).toBeLessThanOrEqual(200);
  });
});
