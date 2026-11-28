import type { PipeTransform } from '@nestjs/common';
import { ValidationError } from '@growthpilot/shared';
import type { z } from 'zod';

/** Validates a request part against a contract schema (docs/API_DESIGN.md §1). */
export class ZodPipe<TSchema extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<TSchema>
> {
  constructor(private readonly schema: TSchema) {}

  transform(value: unknown): z.output<TSchema> {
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
