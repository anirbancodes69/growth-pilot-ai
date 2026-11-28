import { z } from 'zod';

/** Recursively sorts object keys so snapshots only change when the contract changes. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, sortKeys(item)]),
  );
}

/**
 * Stable JSON Schema text for a Zod schema, used with `toMatchFileSnapshot`.
 * `io: 'input'` describes what a producer may send.
 */
export function contractSnapshot(schema: z.ZodType, io: 'input' | 'output' = 'input'): string {
  const jsonSchema = z.toJSONSchema(schema, { io, unrepresentable: 'any' });
  return `${JSON.stringify(sortKeys(jsonSchema), null, 2)}\n`;
}
