import { InternalError } from '@growthpilot/shared';

// Failures of an agent execution that retrying the same request will not fix.
// Provider outages and rate limits use the retryable errors from
// @growthpilot/shared (docs/AGENT_LIFECYCLE.md §5).

/** The model declined the request. Surfaced for review, never treated as success. */
export class ModelRefusalError extends InternalError {
  readonly category: string | null;

  constructor(category: string | null) {
    super(`The model declined the request${category ? ` (${category})` : ''}`);
    this.category = category;
  }
}

/** The final answer did not match the agent's output schema, even after one repair turn. */
export class OutputInvalidError extends InternalError {}

/** The agent reached a configured limit (turns, tool calls or output length). */
export class LimitExceededError extends InternalError {}

/** The provider rejected the request itself (bad configuration, authentication, model ID). */
export class ModelRequestError extends InternalError {}

/** A side effect may or may not have happened; a person must check before anything is repeated. */
export class AmbiguousSideEffectError extends InternalError {}
