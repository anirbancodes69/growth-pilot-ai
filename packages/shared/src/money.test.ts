import { describe, expect, it } from 'vitest';

import {
  addMoney,
  compareMoney,
  costPerMillion,
  money,
  moneyFromDecimal,
  moneyToDecimal,
  subtractMoney,
} from './index.js';

describe('money', () => {
  it.each([
    ['0', 0n],
    ['1', 1_000_000n],
    ['12.50', 12_500_000n],
    ['0.000001', 1n],
    ['-3.25', -3_250_000n],
    ['9007199254740993.000001', 9_007_199_254_740_993_000_001n],
  ])('parses %s exactly', (text, micros) => {
    expect(moneyFromDecimal(text, 'USD').micros).toBe(micros);
  });

  it.each(['', '1.0000001', '1,5', 'abc', '.5', '1.', '+1', '1e3'])('rejects %j', (text) => {
    expect(() => moneyFromDecimal(text, 'USD')).toThrow(TypeError);
  });

  it.each(['0', '1', '12.5', '0.000001', '-3.25', '-0.5'])('round-trips %s', (text) => {
    expect(moneyToDecimal(moneyFromDecimal(text, 'USD'))).toBe(text);
  });

  it('adds without floating point error', () => {
    const sum = addMoney(moneyFromDecimal('0.1', 'USD'), moneyFromDecimal('0.2', 'USD'));
    expect(moneyToDecimal(sum)).toBe('0.3');
  });

  it('subtracts and compares', () => {
    const a = money(5n, 'GBP');
    const b = money(7n, 'GBP');
    expect(subtractMoney(a, b).micros).toBe(-2n);
    expect(compareMoney(a, b)).toBe(-1);
    expect(compareMoney(b, a)).toBe(1);
    expect(compareMoney(a, a)).toBe(0);
  });

  it('refuses to mix currencies', () => {
    expect(() => addMoney(money(1n, 'USD'), money(1n, 'INR'))).toThrow(/Currency mismatch/);
    expect(() => compareMoney(money(1n, 'USD'), money(1n, 'INR'))).toThrow(TypeError);
  });

  it('rejects malformed currency codes', () => {
    expect(() => money(1n, 'usd')).toThrow(TypeError);
    expect(() => money(1n, 'US')).toThrow(TypeError);
  });

  it('computes per-million pricing and rounds up', () => {
    // 7_500 tokens at $2.00 per million = $0.015
    expect(costPerMillion(7_500, 2_000_000n)).toBe(15_000n);
    // 1 token at $0.10 per million = 0.1 micros, rounded up to 1
    expect(costPerMillion(1, 100_000n)).toBe(1n);
    expect(costPerMillion(0, 100_000n)).toBe(0n);
  });

  it('rejects invalid quantities and prices', () => {
    expect(() => costPerMillion(-1, 1n)).toThrow(RangeError);
    expect(() => costPerMillion(1.5, 1n)).toThrow(RangeError);
    expect(() => costPerMillion(1, -1n)).toThrow(RangeError);
  });
});
