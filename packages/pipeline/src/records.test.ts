import { ValidationError } from '@growthpilot/shared';
import { describe, expect, it } from 'vitest';

import {
  decodeCursor,
  encodeCursor,
  normalizeDomain,
  normalizeEmail,
  paginate,
  TIMESTAMP,
  UUID,
} from './records.js';

describe('identifiers', () => {
  it.each([
    ['Example.COM', 'example.com'],
    ['www.example.com', 'example.com'],
    [' WWW.shop.example.co.uk ', 'shop.example.co.uk'],
    // Nothing would be left that names a host.
    ['www.dev', 'www.dev'],
  ])('normalises the domain %j', (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it('compares email addresses without case or surrounding space', () => {
    expect(normalizeEmail(' Ada@Example.COM ')).toBe('ada@example.com');
  });
});

describe('cursors', () => {
  it.each(['2026-02-30T00:00:00.000Z', '2026-13-01T00:00:00.000Z', '0000-01-01T00:00:00.000Z'])(
    'refuses the moment %j, which the database would reject',
    (moment) => {
      expect(() => decodeCursor(encodeCursor(moment), [TIMESTAMP])).toThrow(ValidationError);
    },
  );

  const id = '019a2f10-0000-7000-8000-000000000001';

  it('round-trips the key of the last row of a page', () => {
    const { page, nextCursor } = paginate([id, id, id], 2, (row) => [row]);
    expect(page).toHaveLength(2);
    expect(decodeCursor(nextCursor ?? '', [UUID])).toEqual([id]);
  });

  it('offers no cursor after the last page', () => {
    expect(paginate([id], 2, (row) => [row]).nextCursor).toBeNull();
  });

  it.each([
    ['text', 'nonsense'],
    ['the wrong number of parts', encodeCursor(id, id)],
    ['a part of the wrong form', encodeCursor("'; drop table leads; --")],
    ['something that is not a list', Buffer.from('{"a":1}').toString('base64url')],
  ])('refuses %s', (_label, cursor) => {
    expect(() => decodeCursor(cursor, [UUID])).toThrow(ValidationError);
  });
});
