import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { ValidationError } from '@growthpilot/shared';

import type { ApiRequest } from './request.js';

const HEADER = 'idempotency-key';
const FORMAT = /^[A-Za-z0-9_.:-]{8,200}$/;

/** Required on requests that create work, so a retried request cannot create it twice. */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const value = context.switchToHttp().getRequest<ApiRequest>().header(HEADER);
    if (!value || !FORMAT.test(value)) {
      throw new ValidationError('Request validation failed', {
        details: {
          errors: [
            {
              path: 'Idempotency-Key',
              message: 'Send a unique key of 8 to 200 letters, digits, ".", "_", ":" or "-"',
            },
          ],
        },
      });
    }
    return value;
  },
);
