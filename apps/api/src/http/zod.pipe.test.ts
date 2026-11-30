import { describe, expect, it } from 'vitest';

import { findUnstorable, MAX_DEPTH } from './zod.pipe.js';

const NUL = String.fromCharCode(0);

const nested = (depth: number, leaf: unknown = 'x') => {
  let value = leaf;
  for (let level = 0; level < depth; level += 1) value = [value];
  return value;
};

describe('findUnstorable', () => {
  it('finds nothing in ordinary values', () => {
    for (const value of [undefined, null, 1, true, '', 'a', [], {}, { a: ['b', { c: 'd' }] }]) {
      expect(findUnstorable(value)).toBeUndefined();
    }
    // The six characters "backslash u 0000" are ordinary text.
    expect(findUnstorable({ a: '\\u0000' })).toBeUndefined();
  });

  it('names where a NUL character is', () => {
    const message = 'Must not contain the NUL character';
    expect(findUnstorable(NUL)).toEqual({ path: '', message });
    expect(findUnstorable({ a: ['b', { c: `d${NUL}` }] })).toEqual({ path: 'a.1.c', message });
    expect(findUnstorable({ a: { [`b${NUL}`]: 1 } })).toEqual({ path: 'a', message });
  });

  it('names where half a surrogate pair is, and accepts whole ones', () => {
    const message = 'Must be well-formed Unicode';
    expect(findUnstorable({ a: ['😀', 'b\ud800'] })).toEqual({ path: 'a.1', message });
    expect(findUnstorable({ ['\udc00']: 1 })).toEqual({ path: '', message });
    expect(findUnstorable('😀')).toBeUndefined();
  });

  it('allows nesting up to the limit and no further', () => {
    expect(findUnstorable(nested(MAX_DEPTH))).toBeUndefined();
    expect(findUnstorable(nested(MAX_DEPTH + 1))).toMatchObject({
      message: 'Is nested too deeply',
    });
  });

  it('copes with very deep input and keeps the path short', () => {
    const found = findUnstorable(nested(100_000, NUL));
    expect(found?.message).toBe('Is nested too deeply');
    expect(found?.path.length).toBeLessThanOrEqual(200);
  });
});
