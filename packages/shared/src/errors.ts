/**
 * Typed error hierarchy (docs/ARCHITECTURE.md §6.6).
 *
 * `retryable` drives task retry decisions (docs/AGENT_LIFECYCLE.md §5) and the
 * `code` values map to API problem responses (docs/API_DESIGN.md §1).
 * Error messages and details must never contain secrets or raw external content.
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'IDEMPOTENCY_MISMATCH'
  | 'RATE_LIMITED'
  | 'BUDGET_EXHAUSTED'
  | 'EXTERNAL_SERVICE'
  | 'TIMEOUT'
  | 'INTERNAL';

export interface AppErrorOptions {
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

export abstract class AppError extends Error {
  abstract readonly code: ErrorCode;
  abstract readonly retryable: boolean;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.details = options.details;
  }
}

export class ValidationError extends AppError {
  readonly code = 'VALIDATION_ERROR';
  readonly retryable = false;
}

export class UnauthenticatedError extends AppError {
  readonly code = 'UNAUTHENTICATED';
  readonly retryable = false;
}

export class ForbiddenError extends AppError {
  readonly code = 'FORBIDDEN';
  readonly retryable = false;
}

export class NotFoundError extends AppError {
  readonly code = 'NOT_FOUND';
  readonly retryable = false;
}

export class ConflictError extends AppError {
  readonly code = 'CONFLICT';
  readonly retryable = false;
}

/** An idempotency key was reused for a different request. */
export class IdempotencyMismatchError extends AppError {
  readonly code = 'IDEMPOTENCY_MISMATCH';
  readonly retryable = false;
}

export class RateLimitedError extends AppError {
  readonly code = 'RATE_LIMITED';
  readonly retryable = true;
  readonly retryAfterMs: number | undefined;

  constructor(message: string, options: AppErrorOptions & { retryAfterMs?: number } = {}) {
    super(message, options);
    this.retryAfterMs = options.retryAfterMs;
  }
}

export class BudgetExhaustedError extends AppError {
  readonly code = 'BUDGET_EXHAUSTED';
  readonly retryable = false;
}

export class ExternalServiceError extends AppError {
  readonly code = 'EXTERNAL_SERVICE';
  readonly retryable = true;
}

export class TimeoutError extends AppError {
  readonly code = 'TIMEOUT';
  readonly retryable = true;
}

export class InternalError extends AppError {
  readonly code = 'INTERNAL';
  readonly retryable = false;
}

/** Unknown errors are treated as non-retryable: retrying must be an explicit decision. */
export function isRetryable(error: unknown): boolean {
  return error instanceof AppError && error.retryable;
}
