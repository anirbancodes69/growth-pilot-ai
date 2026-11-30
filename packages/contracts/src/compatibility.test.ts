import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { findBreakingChanges } from './compatibility.js';

const base = z.object({
  id: z.uuid(),
  kind: z.enum(['a', 'b']),
  note: z.string().max(10).optional(),
  nested: z.object({ count: z.number().int() }),
});

const changes = (next: z.ZodType) =>
  findBreakingChanges(z.toJSONSchema(base), z.toJSONSchema(next));

describe('findBreakingChanges', () => {
  it('finds nothing for an identical schema', () => {
    expect(changes(base)).toEqual([]);
  });

  it('allows a new optional property', () => {
    expect(changes(base.extend({ added: z.string().optional() }))).toEqual([]);
  });

  it('allows description changes', () => {
    expect(changes(base.extend({ id: z.uuid().describe('identifier') }))).toEqual([]);
  });

  const growable = (values: [string, ...string[]]) =>
    base.extend({ kind: z.enum(values).meta({ 'x-growable': true }) });

  it('allows a value added to a vocabulary marked as growable', () => {
    expect(changes(growable(['a', 'b', 'c']))).toEqual([]);
  });

  it('still reports a value removed from a growable vocabulary', () => {
    expect(changes(growable(['a', 'c']))).toEqual(['$.kind.enum: "b" removed']);
  });

  it.each([
    ['a removed property', base.omit({ note: true }), /note: property removed/],
    ['a new required property', base.extend({ added: z.string() }), /added: became required/],
    [
      'optional becoming required',
      base.extend({ note: z.string().max(10) }),
      /note: became required/,
    ],
    [
      'required becoming optional',
      base.extend({ id: z.uuid().optional() }),
      /id: no longer required/,
    ],
    ['a type change', base.extend({ id: z.number() }), /\$\.id/],
    ['an added enum value', base.extend({ kind: z.enum(['a', 'b', 'c']) }), /kind\.enum/],
    ['a removed enum value', base.extend({ kind: z.enum(['a']) }), /kind\.enum/],
    ['a changed limit', base.extend({ note: z.string().max(5).optional() }), /note\.maxLength/],
    ['a nested change', base.extend({ nested: z.object({ count: z.string() }) }), /nested\.count/],
    ['becoming nullable', base.extend({ id: z.uuid().nullable() }), /\$\.id/],
  ])('reports %s', (_label, next, expected) => {
    expect(changes(next).join('\n')).toMatch(expected);
  });
});
