import { describe, expect, it } from 'vitest';

import { locateQuote } from './evidence.js';

/** The stored quote must be exactly what the offsets select, counted in characters. */
const sliced = (body: string, start: number, end: number) =>
  Array.from(body).slice(start, end).join('');

describe('locating a quote', () => {
  it.each([
    ['at the start', 'We use a spreadsheet.', 'We use'],
    ['in the middle', 'We use a spreadsheet.', 'a spreadsheet'],
    ['the whole body', 'We use a spreadsheet.', 'We use a spreadsheet.'],
    ['after characters outside the basic plane', '😀😀 We pay £40 a month', 'pay £40'],
    ['containing them', 'Great 😀 but slow', 'Great 😀 but'],
    ['across lines', 'It takes\nthree hours.', 'takes\nthree'],
    ['across lines ending in carriage returns', 'It takes\r\nthree hours.', 'takes\nthree'],
    ['around an invisible character', 'We copy it by ha\u200Bnd daily', 'by hand daily'],
  ])('finds a quote %s', (_label, body, quote) => {
    const span = locateQuote(body, quote);
    expect(span).not.toBeNull();
    if (!span) return;
    expect(span.text).toBe(sliced(body, span.start, span.end));
    expect(span.end - span.start).toBe(Array.from(span.text).length);
    expect(span.text.replace(/[\r\u200B]/g, '')).toBe(quote);
  });

  it.each([
    ['words that were never said', 'We use a spreadsheet.', 'We pay for software'],
    ['a different case', 'We use a spreadsheet.', 'we use'],
    ['a paraphrase of the spacing', 'It takes\nthree hours.', 'takes three'],
    ['a corrected typo', 'We use a spredsheet.', 'spreadsheet'],
    ['two characters', 'We use a spreadsheet.', 'We'],
    ['only spaces', 'a    b', '    '],
    ['only invisible characters', 'abc\u200B\u200B\u200Bdef', '\u200B\u200B\u200B'],
  ])('refuses %s', (_label, body, quote) => {
    expect(locateQuote(body, quote)).toBeNull();
  });

  // Words quoted back to us are ours, not the sender's.
  it.each([
    ['a quoted line', 'No.\n> Do you struggle with scheduling?', 'struggle with scheduling'],
    [
      'an unmarked quote',
      'No.\nOn Mon, Ada wrote:\nYou lose hours to scheduling.',
      'lose hours to scheduling',
    ],
    [
      'a forwarded block',
      'No.\n-----Original Message-----\nWe will pay for a pilot.',
      'pay for a pilot',
    ],
    ['a quote running into quoted text', 'Yes\n> we pay monthly', 'Yes\n> we'],
  ])('refuses text from %s', (_label, body, quote) => {
    expect(locateQuote(body, quote)).toBeNull();
  });

  it('answers quickly when the words recur throughout the longest message', () => {
    const body = `${'> aaaaaaaa\n'.repeat(1_800)}no`;
    const started = performance.now();
    for (let claim = 0; claim < 30; claim += 1) {
      expect(locateQuote(body, 'aaa')).toBeNull();
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('finds the sender’s occurrence after others that contain wider characters', () => {
    const body = '> 😀 pay 😀 pay\nwe 😀 pay';
    const span = locateQuote(body, 'pay');
    expect(span && Array.from(body).slice(span.start, span.end).join('')).toBe('pay');
    expect(span?.start).toBe(Array.from(body).length - 3);
  });

  it('takes the sender’s own occurrence when the words were also quoted', () => {
    const body = '> do you pay for it?\nwe do pay for it';
    expect(locateQuote(body, 'pay for it')).toMatchObject({ start: body.lastIndexOf('pay') });
  });
});
