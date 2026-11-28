import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import {
  PROBLEM_TYPES,
  problemTypeUri,
  type ProblemCode,
  type ProblemDetails,
} from '@growthpilot/contracts';
import { AppError, RateLimitedError, type Logger } from '@growthpilot/shared';

import type { ApiRequest } from './request.js';

interface ProblemResponse {
  status(code: number): ProblemResponse;
  setHeader(name: string, value: string): unknown;
  type(value: string): ProblemResponse;
  send(body: string): unknown;
}

function describe(error: unknown): {
  code: ProblemCode;
  status?: number;
  detail?: string;
  errors?: ProblemDetails['errors'];
} {
  if (error instanceof AppError) {
    // Server-side failures are not described to the caller.
    if (!(error.code in PROBLEM_TYPES) || error.code === 'INTERNAL') return { code: 'INTERNAL' };
    const errors = error.details?.['errors'] as ProblemDetails['errors'];
    return {
      code: error.code as ProblemCode,
      detail: error.message,
      ...(errors ? { errors } : {}),
    };
  }
  // Framework and body-parser errors carry an HTTP status.
  const status =
    error instanceof HttpException ? error.getStatus() : (error as { status?: number }).status;
  if (status === 404) return { code: 'NOT_FOUND' };
  if (status !== undefined && status >= 400 && status < 500) {
    return { code: 'VALIDATION_ERROR', status, detail: 'The request could not be read' };
  }
  return { code: 'INTERNAL' };
}

/** Renders every error as RFC 9457 `application/problem+json`. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<ApiRequest>();
    const response = http.getResponse<ProblemResponse>();
    const { code, detail, errors, status: override } = describe(error);
    const { title } = PROBLEM_TYPES[code];
    const status = override ?? PROBLEM_TYPES[code].status;
    const traceId = request.traceId ?? 'unknown';

    if (code === 'INTERNAL') this.logger.error({ err: error, traceId }, 'request failed');
    if (error instanceof RateLimitedError && error.retryAfterMs !== undefined) {
      response.setHeader('Retry-After', String(Math.ceil(error.retryAfterMs / 1_000)));
    }

    const problem: ProblemDetails = {
      type: problemTypeUri(code),
      title,
      status,
      ...(detail ? { detail } : {}),
      ...(errors ? { errors } : {}),
      // Path only: query strings may carry sensitive values.
      instance: request.originalUrl.split('?')[0] ?? '/',
      code,
      traceId,
    };
    response.status(status).type('application/problem+json').send(JSON.stringify(problem));
  }
}
