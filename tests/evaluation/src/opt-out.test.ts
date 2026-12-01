// How well the deterministic opt-out rules do on labelled replies. The rules are
// code, so these are measurements of what runs, not of a model.
import { detectOptOut } from '@growthpilot/pipeline';
import { describe, expect, it } from 'vitest';

import { EXTRACTION_CASES } from './extraction-cases.js';
import { OPT_OUT_CASES, type OptOutCase } from './opt-out-cases.js';

const recognised = (testCase: OptOutCase) => detectOptOut(testCase) !== null;
const refusals = OPT_OUT_CASES.filter((testCase) => testCase.refuses);
const others = OPT_OUT_CASES.filter((testCase) => !testCase.refuses);

/**
 * Refusals the rules do not recognise (security finding SR-38). Changing the rules
 * changes this list, so that what they miss is always stated. Only a model or a
 * person catches these.
 */
const KNOWN_MISSES: readonly string[] = [
  // Indirect wording.
  'We would rather you did not write to us any further.',
  'Kindly refrain from further correspondence.',
  "I'm not interested and I don't want to hear from you.",
  'Lose my number.',
  'This is spam. Cease immediately.',
  "I'd appreciate it if these emails stopped.",
  'Take my name off, will you?',
  'No further communication is wanted.',
  // Other languages.
  'Merci de ne plus me contacter.',
  'Bitte keine weiteren E-Mails.',
  'कृपया मुझे दोबारा ईमेल न करें।',
  // HTML.
  '<p>unsubscribe</p>',
];

describe('the opt-out rules on labelled replies', () => {
  it('suppress nobody who did not ask', () => {
    expect(others.filter(recognised).map((testCase) => testCase.body)).toEqual([]);
  });

  it('miss exactly the refusals listed as missed', () => {
    const missed = refusals.filter((testCase) => !recognised(testCase));
    expect(missed.map((testCase) => testCase.body)).toEqual(KNOWN_MISSES);
  });

  it('are measured on enough of both kinds', () => {
    expect(refusals.length).toBeGreaterThanOrEqual(25);
    expect(others.length).toBeGreaterThanOrEqual(20);
  });

  it.each(EXTRACTION_CASES.map((testCase) => [testCase.id, testCase] as const))(
    'agree with the label of extraction case %s',
    (_id, testCase) => {
      expect(detectOptOut(testCase) !== null).toBe(testCase.optOut === 'rules');
    },
  );
});
