import { z } from 'zod';

import { agentKeySchema, entityRefSchema, timestampSchema, uuidSchema } from '../common.js';

/** Producer identity (docs/EVENT_CONTRACTS.md §1). */
export const eventSourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('agent'),
    agentKey: agentKeySchema,
    agentVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    executionId: uuidSchema,
  }),
  z.object({ kind: z.literal('user'), userId: uuidSchema }),
  z.object({ kind: z.literal('system') }),
  z.object({ kind: z.literal('integration') }),
]);

/** Builds the complete schema of one event type at one major payload version. */
export function defineEvent<
  const TType extends string,
  const TVersion extends number,
  TPayload extends z.ZodType,
>(eventType: TType, schemaVersion: TVersion, payload: TPayload) {
  return {
    eventType,
    schemaVersion,
    payload,
    schema: z.object({
      eventId: uuidSchema,
      eventType: z.literal(eventType),
      schemaVersion: z.literal(schemaVersion),
      tenantId: uuidSchema,
      occurredAt: timestampSchema,
      source: eventSourceSchema,
      correlationId: uuidSchema,
      causationId: uuidSchema.nullable(),
      entityRefs: z.array(entityRefSchema),
      payload,
    }),
  };
}
