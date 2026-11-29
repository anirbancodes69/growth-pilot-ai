import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { structuredOutputSchema, toolInputSchema } from './schema.js';

describe('structuredOutputSchema', () => {
  it('closes every object and keeps required fields', () => {
    const schema = structuredOutputSchema(
      z.object({ score: z.number(), items: z.array(z.object({ id: z.uuid() })) }),
    );
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['score', 'items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: { id: { type: 'string', format: 'uuid' } },
          },
        },
      },
    });
  });

  it('moves limits the API cannot enforce into descriptions', () => {
    const schema = structuredOutputSchema(
      z.object({ title: z.string().max(10), score: z.number().min(0).max(100) }),
    );
    const text = JSON.stringify(schema);
    expect(text).not.toContain('"maxLength":10');
    expect(text).toContain('maxLength: 10');
    expect(text).toContain('maximum: 100');
  });

  it('supports nullable and enumerated values', () => {
    expect(() =>
      structuredOutputSchema(z.object({ tier: z.enum(['A', 'B']).nullable() })),
    ).not.toThrow();
  });

  it.each([
    ['a non-object answer', z.string()],
    ['a record', z.object({ map: z.record(z.string(), z.number()) })],
    ['a tuple', z.object({ pair: z.tuple([z.string(), z.number()]) })],
    ['an unknown value', z.object({ anything: z.unknown() })],
    ['an open object', z.object({ open: z.looseObject({}) })],
  ])('rejects %s', (_label, schema) => {
    expect(() => structuredOutputSchema(schema)).toThrow(/not usable/);
  });

  it('rejects recursive schemas', () => {
    const Node: z.ZodType = z.object({
      get children() {
        return z.array(Node);
      },
    });
    expect(() => structuredOutputSchema(Node)).toThrow();
  });
});

describe('toolInputSchema', () => {
  it('describes the input a caller may send', () => {
    expect(toolInputSchema(z.strictObject({ q: z.string(), n: z.number().default(1) }))).toEqual({
      type: 'object',
      properties: { q: { type: 'string' }, n: { type: 'number', default: 1 } },
      required: ['q'],
      additionalProperties: false,
    });
  });

  it('requires an object', () => {
    expect(() => toolInputSchema(z.string())).toThrow(TypeError);
  });
});
