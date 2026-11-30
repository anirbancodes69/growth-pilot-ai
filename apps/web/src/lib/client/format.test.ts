import { describe, expect, it } from 'vitest';

import { formatDuration, formatMicros, formatMs, formatShare, parseDollars } from './format.js';

describe('formatMicros', () => {
  it.each([
    ['0', '$0.00'],
    ['1', '$0.000001'],
    ['2500', '$0.0025'],
    ['1000000', '$1.00'],
    ['1234567890123', '$1,234,567.890123'],
    ['999999999999999999', '$999,999,999,999.999999'],
  ])('shows %s as %s', (micros, text) => {
    expect(formatMicros(micros)).toBe(text);
  });
});

describe('parseDollars', () => {
  it.each([
    ['1', '1000000'],
    ['0.5', '500000'],
    [' 12.345678 ', '12345678'],
    ['0', '0'],
  ])('reads %s', (text, micros) => {
    expect(parseDollars(text)).toBe(micros);
  });

  it.each(['', '-1', '1e3', '1.0000001', '$1', '1,000', 'abc'])('refuses %s', (text) => {
    expect(parseDollars(text)).toBeUndefined();
  });
});

describe('durations and shares', () => {
  it('chooses a readable unit', () => {
    expect(formatMs(12.4)).toBe('12 ms');
    expect(formatMs(1_500)).toBe('1.5 s');
    expect(formatMs(600_000)).toBe('10 min');
    expect(formatMs(null)).toBe('—');
    expect(formatDuration('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:02.000Z')).toBe('2.0 s');
    expect(formatDuration('2026-01-01T00:00:00.000Z', null)).toBe('—');
  });

  it('shows a share as a percentage', () => {
    expect(formatShare(0.125)).toBe('13%');
    expect(formatShare(null)).toBe('—');
  });
});
