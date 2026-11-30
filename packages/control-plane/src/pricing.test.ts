import { describe, expect, it } from 'vitest';

import { costOf, PRICE_BOOK, tokensCost, worstCaseCost } from './pricing.js';

const usage = (inputTokens: number, outputTokens: number, read = 0, write = 0) => ({
  inputTokens,
  outputTokens,
  cacheReadTokens: read,
  cacheWriteTokens: write,
});

describe('model costs', () => {
  it.each([
    // $2 input + $10 output + $0.10 cache read + $2.50 cache write per million.
    ['claude-sonnet-5-5', 14_600_000n],
    ['claude-opus-5-5', 29_200_000n],
    ['simulated', 0n],
  ])('prices a million tokens of each kind on %s', (model, total) => {
    const cost = costOf(PRICE_BOOK, model, usage(1_000_000, 1_000_000, 1_000_000, 1_000_000));
    expect(cost.totalMicros).toBe(total);
    expect(cost.source).toBe('VERIFIED');
  });

  it('rounds every line up to a whole micro', () => {
    expect(tokensCost(1, 100_000n)).toBe(1n);
    expect(tokensCost(0, 100_000n)).toBe(0n);
    expect(tokensCost(11, 100_000n)).toBe(2n);
  });

  it('leaves out kinds that were not used', () => {
    expect(costOf(PRICE_BOOK, 'claude-sonnet-5-5', usage(5, 0)).lines).toEqual([
      { unit: 'input_token', quantity: 5, pricePerMillionMicros: 2_000_000n, costMicros: 10n },
    ]);
  });

  it('applies the long-prompt rates above the threshold, counting cached input', () => {
    const rate = (input: number, read: number) =>
      costOf(PRICE_BOOK, 'claude-haiku-5-5', usage(input, 1, read)).lines[0]?.pricePerMillionMicros;
    expect(rate(100_000, 0)).toBe(100_000n);
    expect(rate(100_001, 0)).toBe(500_000n);
    expect(rate(1, 100_000)).toBe(500_000n);
  });

  it('charges an unknown model the highest rates and says it is an estimate', () => {
    const cost = costOf(PRICE_BOOK, 'claude-next', usage(1_000_000, 1_000_000));
    expect(cost).toMatchObject({ source: 'ESTIMATED', totalMicros: 60_000_000n });
  });

  it('reserves for the dearer of fresh input and cache writing', () => {
    expect(
      worstCaseCost(PRICE_BOOK, 'claude-sonnet-5-5', {
        inputTokens: 1_000_000,
        maxOutputTokens: 100_000,
      }),
    ).toBe(3_500_000n);
  });

  it('never costs more than was reserved, however the input divides', () => {
    for (const model of Object.keys(PRICE_BOOK)) {
      const reserved = worstCaseCost(PRICE_BOOK, model, {
        inputTokens: 30_000,
        maxOutputTokens: 500,
      });
      for (const [input, read, write] of [
        [30_000, 0, 0],
        [0, 30_000, 0],
        [0, 0, 30_000],
        [10_000, 10_000, 10_000],
      ] as const) {
        // Each line rounds up separately, which can add at most a micro per line.
        const spent = costOf(PRICE_BOOK, model, usage(input, 500, read, write)).totalMicros;
        expect(spent).toBeLessThanOrEqual(reserved + 3n);
      }
    }
  });
});
