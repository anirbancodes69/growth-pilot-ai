import { describe, expect, it } from 'vitest';

import {
  AppError,
  BudgetExhaustedError,
  ConflictError,
  ExternalServiceError,
  ForbiddenError,
  InternalError,
  isRetryable,
  NotFoundError,
  RateLimitedError,
  TimeoutError,
  UnauthenticatedError,
  ValidationError,
} from './index.js';

describe('error hierarchy', () => {
  it.each([
    [ValidationError, 'VALIDATION_ERROR', false],
    [UnauthenticatedError, 'UNAUTHENTICATED', false],
    [ForbiddenError, 'FORBIDDEN', false],
    [NotFoundError, 'NOT_FOUND', false],
    [ConflictError, 'CONFLICT', false],
    [RateLimitedError, 'RATE_LIMITED', true],
    [BudgetExhaustedError, 'BUDGET_EXHAUSTED', false],
    [ExternalServiceError, 'EXTERNAL_SERVICE', true],
    [TimeoutError, 'TIMEOUT', true],
    [InternalError, 'INTERNAL', false],
  ] as const)('%o has code %s and retryable=%s', (ErrorClass, code, retryable) => {
    const error = new ErrorClass('boom');
    expect(error).toBeInstanceOf(AppError);
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe(code);
    expect(error.retryable).toBe(retryable);
    expect(isRetryable(error)).toBe(retryable);
    expect(error.name).toBe(ErrorClass.name);
  });

  it('keeps the cause and details', () => {
    const cause = new Error('socket closed');
    const error = new ExternalServiceError('provider failed', {
      cause,
      details: { provider: 'search' },
    });
    expect(error.cause).toBe(cause);
    expect(error.details).toEqual({ provider: 'search' });
  });

  it('carries retry-after for rate limits', () => {
    expect(new RateLimitedError('slow down', { retryAfterMs: 1500 }).retryAfterMs).toBe(1500);
  });

  it('treats unknown errors as non-retryable', () => {
    expect(isRetryable(new Error('x'))).toBe(false);
    expect(isRetryable('x')).toBe(false);
    expect(isRetryable(undefined)).toBe(false);
  });
});
