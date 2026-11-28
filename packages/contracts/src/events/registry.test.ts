import { describe, expect, it } from 'vitest';

import { parseEvent, UnknownEventError } from './registry.js';

const id = '019a2f10-0000-7000-8000-000000000001';

const event = {
  eventId: id,
  eventType: 'APPROVAL_RESOLVED',
  schemaVersion: 1,
  tenantId: id,
  occurredAt: '2026-11-29T10:00:00.000Z',
  source: { kind: 'system' },
  correlationId: id,
  causationId: null,
  entityRefs: [{ type: 'approval', id }],
  payload: { approvalId: id, decision: 'APPROVED', taskId: id },
};

describe('parseEvent', () => {
  it('accepts a valid event', () => {
    expect(parseEvent(event)).toEqual(event);
  });

  it('tolerates additive payload fields from a newer producer by dropping them', () => {
    const parsed = parseEvent({ ...event, payload: { ...event.payload, extra: 'x' } });
    expect(parsed.payload).toEqual(event.payload);
  });

  it.each([
    ['unknown type', { ...event, eventType: 'NOPE' }],
    ['unknown version', { ...event, schemaVersion: 2 }],
  ])('rejects an %s', (_label, input) => {
    expect(() => parseEvent(input)).toThrow(UnknownEventError);
  });

  it.each([
    ['missing tenant', { ...event, tenantId: undefined }],
    ['bad decision', { ...event, payload: { ...event.payload, decision: 'MAYBE' } }],
    ['agent source without identity', { ...event, source: { kind: 'agent' } }],
    ['non-UTC timestamp', { ...event, occurredAt: '2026-11-29T10:00:00+05:30' }],
  ])('rejects an event with %s', (_label, input) => {
    expect(() => parseEvent(input)).toThrow();
  });
});
