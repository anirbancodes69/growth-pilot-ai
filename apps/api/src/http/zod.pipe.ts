import type { PipeTransform } from '@nestjs/common';
import { ValidationError } from '@growthpilot/shared';
import type { z } from 'zod';

/** Longer paths are cut short: they are only there to help find the value. */
const MAX_PATH = 200;
/** Far beyond any real request; deeper values overflow the stack here or in PostgreSQL. */
export const MAX_DEPTH = 64;

export interface Unstorable {
  readonly path: string;
  readonly message: string;
}

/**
 * The first thing in a request that could be accepted but not stored faithfully:
 * the NUL character (which PostgreSQL holds neither in text nor in JSON) or half
 * of a surrogate pair in a string or property name, or nesting beyond any real
 * use. Walks with its own stack, so deeply nested input cannot exhaust the call
 * stack.
 */
export function findUnstorable(value: unknown): Unstorable | undefined {
  const nul = (path: string) => ({ path, message: 'Must not contain the NUL character' });
  const malformed = (path: string) => ({ path, message: 'Must be well-formed Unicode' });
  const pending: [unknown, string, number][] = [[value, '', 0]];
  let next = pending.pop();
  while (next) {
    const [item, path, depth] = next;
    if (typeof item === 'string') {
      if (item.includes('\0')) return nul(path);
      if (!item.isWellFormed()) return malformed(path);
    } else if (typeof item === 'object' && item !== null) {
      if (depth >= MAX_DEPTH) return { path, message: 'Is nested too deeply' };
      for (const [key, child] of Object.entries(item)) {
        // The offending name is not repeated back.
        if (key.includes('\0')) return nul(path);
        if (!key.isWellFormed()) return malformed(path);
        pending.push([child, (path ? `${path}.${key}` : key).slice(0, MAX_PATH), depth + 1]);
      }
    }
    next = pending.pop();
  }
  return undefined;
}

/** Validates a request part against a contract schema (docs/API_DESIGN.md §1). */
export class ZodPipe<TSchema extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<TSchema>
> {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): z.output<TSchema> {
    const unstorable = findUnstorable(value);
    if (unstorable) {
      throw new ValidationError('Request validation failed', {
        details: { errors: [unstorable] },
      });
    }
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    throw new ValidationError('Request validation failed', {
      details: {
        // Messages describe the rule; they never include the submitted value.
        errors: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
}
