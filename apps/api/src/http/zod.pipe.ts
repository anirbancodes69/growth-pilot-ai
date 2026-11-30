import type { PipeTransform } from '@nestjs/common';
import { ValidationError } from '@growthpilot/shared';
import type { z } from 'zod';

/** Longer paths are cut short: they are only there to help find the value. */
const MAX_PATH = 200;

/**
 * The path of the first string or property name that contains U+0000. Walks with
 * its own stack, so deeply nested input cannot exhaust the call stack.
 */
export function findNul(value: unknown): string | undefined {
  const pending: [unknown, string][] = [[value, '']];
  let next = pending.pop();
  while (next) {
    const [item, path] = next;
    if (typeof item === 'string') {
      if (item.includes('\0')) return path;
    } else if (typeof item === 'object' && item !== null) {
      for (const [key, child] of Object.entries(item)) {
        // The offending name is not repeated back.
        if (key.includes('\0')) return path;
        pending.push([child, (path ? `${path}.${key}` : key).slice(0, MAX_PATH)]);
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
    // PostgreSQL cannot store it, in text or in JSON, so it is refused as input.
    const path = findNul(value);
    if (path !== undefined) {
      throw new ValidationError('Request validation failed', {
        details: { errors: [{ path, message: 'Must not contain the NUL character' }] },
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
