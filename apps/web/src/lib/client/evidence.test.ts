import type { ClaimResponse } from '@growthpilot/contracts';
import { describe, expect, it } from 'vitest';

import { allPages, claimLabel, groupClaims, splitAtSpan, type Page } from './evidence.js';

const claim = (
  id: string,
  type: ClaimResponse['type'],
  verification: ClaimResponse['verification'] = 'UNVERIFIED',
): ClaimResponse => ({
  id,
  conversationId: id,
  messageId: id,
  type,
  quote: 'abc',
  quoteStart: 0,
  quoteEnd: 3,
  directness: 'STATED',
  confidencePercent: 50,
  explanation: 'x',
  verification,
  verifiedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('grouping claims', () => {
  it('never counts praise or hypothetical interest as evidence, even when confirmed', () => {
    const groups = groupClaims([
      claim('a', 'PROBLEM_SIGNAL'),
      claim('b', 'COMPLIMENT', 'HUMAN_CONFIRMED'),
      claim('c', 'HYPOTHETICAL_INTEREST'),
      claim('d', 'COMMITMENT', 'HUMAN_REJECTED'),
      claim('e', 'COMPLIMENT', 'HUMAN_REJECTED'),
      claim('f', 'CURRENT_EXPENDITURE', 'HUMAN_CONFIRMED'),
    ]);
    const ids = (claims: ClaimResponse[]) => claims.map((item) => item.id);
    expect(ids(groups.evidence)).toEqual(['a', 'f']);
    expect(ids(groups.notDemand)).toEqual(['b', 'c']);
    expect(ids(groups.rejected)).toEqual(['d', 'e']);
  });

  it('names a type in words', () => {
    expect(claimLabel('PAST_BEHAVIOUR')).toBe('Past behaviour');
  });
});

describe('cutting a body around a quote', () => {
  it('counts characters, so that emoji do not shift the highlight', () => {
    expect(splitAtSpan('😀😀 we pay monthly', 3, 9)).toEqual(['😀😀 ', 'we pay', ' monthly']);
  });

  it('handles a quote at either end', () => {
    expect(splitAtSpan('abc', 0, 3)).toEqual(['', 'abc', '']);
  });
});

describe('reading every page', () => {
  const pages: Record<string, Page<number>> = {
    first: { data: [1, 2], nextCursor: 'second' },
    second: { data: [3], nextCursor: null },
  };
  const load = (cursor: string | null) =>
    Promise.resolve(pages[cursor ?? 'first'] ?? { data: [], nextCursor: null });

  it('follows the cursor to the end', async () => {
    await expect(allPages(load)).resolves.toEqual({ data: [1, 2, 3], complete: true });
  });

  it('says when it stopped before the end', async () => {
    await expect(allPages(load, 1)).resolves.toEqual({ data: [1, 2], complete: false });
  });
});
