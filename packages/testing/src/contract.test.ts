import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { contractSnapshot } from './contract.js';

describe('contractSnapshot', () => {
  it('is independent of property declaration order', () => {
    const a = z.object({ id: z.string(), count: z.number() });
    const b = z.object({ count: z.number(), id: z.string() });
    // "required" is an array and keeps declaration order; properties are sorted.
    const properties = (text: string) => (JSON.parse(text) as { properties: object }).properties;
    expect(JSON.stringify(properties(contractSnapshot(a)))).toBe(
      JSON.stringify(properties(contractSnapshot(b))),
    );
  });

  it('changes when a field type changes', () => {
    expect(contractSnapshot(z.object({ id: z.string() }))).not.toBe(
      contractSnapshot(z.object({ id: z.number() })),
    );
  });
});
