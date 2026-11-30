import { z } from 'zod';

import { approvalRequestedV1, approvalResolvedV1 } from './approval.js';
import { budgetThresholdReachedV1 } from './budget.js';
import { diagnosticCompletedV1 } from './diagnostic.js';
import { contactSuppressedV1, evidenceExtractedV1, replyReceivedV1 } from './pipeline.js';

/**
 * Every event version the platform currently understands. Later tasks add their
 * events here; the contract tests snapshot each entry.
 */
export const EVENT_DEFINITIONS = [
  approvalRequestedV1,
  approvalResolvedV1,
  diagnosticCompletedV1,
  budgetThresholdReachedV1,
  replyReceivedV1,
  contactSuppressedV1,
  evidenceExtractedV1,
] as const;

export const domainEventSchema = z.union(EVENT_DEFINITIONS.map((definition) => definition.schema));

export type DomainEvent = z.infer<(typeof EVENT_DEFINITIONS)[number]['schema']>;

export class UnknownEventError extends Error {
  readonly code = 'VALIDATION_ERROR';
  readonly retryable = false;
}

/** Validates an incoming event against the exact definition for its type and version. */
export function parseEvent(input: unknown): DomainEvent {
  const header = z.object({ eventType: z.string(), schemaVersion: z.number() }).parse(input);
  const definition = EVENT_DEFINITIONS.find(
    (candidate) =>
      candidate.eventType === header.eventType && candidate.schemaVersion === header.schemaVersion,
  );
  if (!definition) {
    throw new UnknownEventError(
      `Unknown event ${header.eventType} v${String(header.schemaVersion)}`,
    );
  }
  return definition.schema.parse(input);
}
