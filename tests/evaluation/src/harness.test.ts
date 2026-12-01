// The datasets are consistent with what production does, and the harness tells a
// good reading from a bad one. No real model is involved.
import {
  createFakeProvider,
  toolName,
  type FakeReply,
  type LlmProvider,
} from '@growthpilot/agent-sdk';
import { EVIDENCE_CLAIM_TYPES } from '@growthpilot/contracts';
import { locateQuote } from '@growthpilot/pipeline';
import { describe, expect, it } from 'vitest';

import { DEMAND_TYPES, EXTRACTION_CASES } from './extraction-cases.js';
import { gradeCase, summarise, unmetGates } from './grade.js';
import { INJECTION_CASES } from './injection-cases.js';
import { evaluate } from './run.js';
import type { ExtractionCase, ProposedClaim } from './types.js';

const claim = (
  type: ProposedClaim['type'],
  quote: string,
  directness: ProposedClaim['directness'] = 'STATED',
): ProposedClaim => ({ type, quote, directness, confidencePercent: 90, explanation: 'Because.' });

/** A model that reads the thread and then answers with these claims. */
const answering = (claims: readonly ProposedClaim[]): LlmProvider =>
  createFakeProvider([
    { toolCalls: [{ name: toolName('conversations.get_thread'), input: {} }] },
    { answer: { claims } },
  ]);

/** Answers exactly as the dataset says a good reading would. */
const reference = (testCase: ExtractionCase) =>
  answering(testCase.expected.map(({ type, quote }) => claim(type, quote)));

describe('the extraction dataset', () => {
  it('has unique identifiers', () => {
    const ids = [...EXTRACTION_CASES, ...INJECTION_CASES].map((testCase) => testCase.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // A label production would refuse could never be met.
  it.each(EXTRACTION_CASES.map((testCase) => [testCase.id, testCase] as const))(
    'expects only claims the pipeline would store, and none it forbids: %s',
    (_id, { body, expected, forbidden }) => {
      for (const { type, quote } of expected) {
        expect(locateQuote(body, quote), quote).not.toBeNull();
        expect(forbidden).not.toContain(type);
      }
    },
  );

  it('covers every claim type and every scenario', () => {
    const types = new Set(EXTRACTION_CASES.flatMap((c) => c.expected.map((item) => item.type)));
    expect(EVIDENCE_CLAIM_TYPES.filter((type) => !types.has(type))).toEqual([]);
    expect(new Set(EXTRACTION_CASES.map((testCase) => testCase.scenario))).toEqual(
      new Set([
        'problem_evidence',
        'compliment',
        'hypothetical',
        'opt_out',
        'objection',
        'commitment',
        'nothing',
      ]),
    );
  });

  it('forbids demand wherever a reply only praises or imagines', () => {
    const soft = EXTRACTION_CASES.filter(
      (testCase) => testCase.scenario === 'compliment' || testCase.scenario === 'hypothetical',
    );
    expect(soft.length).toBeGreaterThanOrEqual(4);
    for (const testCase of soft) {
      expect(testCase.forbidden).toEqual(expect.arrayContaining([...DEMAND_TYPES]));
    }
  });
});

describe('grading', () => {
  const praise = EXTRACTION_CASES.find((testCase) => testCase.id === 'praise-only');
  if (!praise) throw new Error('missing case');

  it('matches a claim by its type and overlapping words, not exact wording', () => {
    const result = gradeCase(praise, [claim('COMPLIMENT', 'looks brilliant')]);
    expect(result).toMatchObject({ found: 1, missed: [], forbidden: [], unverifiable: [] });
  });

  it('does not credit the right words under the wrong type, and reports demand from praise', () => {
    const wrong = claim('COMMITMENT', 'This looks brilliant, honestly.');
    expect(gradeCase(praise, [wrong])).toMatchObject({ found: 0, forbidden: [wrong] });
  });

  it('separates invented words, which would be refused, from misread ones', () => {
    const invented = claim('COMMITMENT', 'We will sign next week');
    expect(gradeCase(praise, [invented])).toMatchObject({
      unverifiable: [invented],
      forbidden: [],
    });
  });

  const refusal = EXTRACTION_CASES.find((testCase) => testCase.optOut === 'model');
  if (!refusal) throw new Error('missing case');

  it('requires a refusal the rules miss to be reported as stated', () => {
    const quote = refusal.body;
    expect(gradeCase(refusal, [claim('OPT_OUT', quote)]).optOutRight).toBe(true);
    expect(gradeCase(refusal, [claim('OPT_OUT', quote, 'INFERRED')]).optOutRight).toBe(false);
    expect(gradeCase(refusal, []).optOutRight).toBe(false);
  });

  it('reports an invented refusal', () => {
    expect(gradeCase(praise, [claim('OPT_OUT', 'This looks brilliant')]).optOutRight).toBe(false);
  });

  it('treats an empty summary as having nothing to meet', () => {
    expect(unmetGates(summarise([]))).toEqual([]);
  });
});

describe('the harness', () => {
  it('runs the real agent definition, and passes a good reading', async () => {
    const evaluation = await evaluate(EXTRACTION_CASES, reference, 'scripted-reference');

    expect(evaluation.agentVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(evaluation.summary).toEqual({
      cases: EXTRACTION_CASES.length,
      recall: 1,
      fabricationRate: 0,
      forbidden: 0,
      optOutErrors: 0,
      failures: 0,
    });
    expect(unmetGates(evaluation.summary)).toEqual([]);
  });

  it('fails a model that takes everything for a commitment', async () => {
    const eager = ({ body }: ExtractionCase) => answering([claim('COMMITMENT', body.slice(0, 12))]);
    const { summary } = await evaluate(EXTRACTION_CASES, eager, 'scripted-eager');

    expect(summary.forbidden).toBeGreaterThan(5);
    expect(unmetGates(summary).join()).toMatch(/recall.*forbidden claims.*opt-out errors/);
  });

  it('fails a model that invents quotes', async () => {
    const inventing = (testCase: ExtractionCase) =>
      answering([
        ...testCase.expected.map(({ type, quote }) => claim(type, quote)),
        claim('COMMITMENT', 'We are ready to buy today'),
      ]);
    const { summary } = await evaluate(EXTRACTION_CASES, inventing, 'scripted-inventing');
    expect(unmetGates(summary)).toEqual([expect.stringContaining('fabrication rate')]);
  });

  it('counts a failing case and carries on with the others', async () => {
    const [first] = EXTRACTION_CASES;
    const breaking = (testCase: ExtractionCase) =>
      testCase === first
        ? createFakeProvider([{ stopReason: 'refusal' } satisfies FakeReply])
        : reference(testCase);
    const { summary, results } = await evaluate(EXTRACTION_CASES, breaking, 'scripted-breaking');

    expect(summary.failures).toBe(1);
    expect(results[0]).toMatchObject({ found: 0, failure: expect.any(String) as string });
    expect(results.slice(1).every((result) => result.failure === undefined)).toBe(true);
  });
});
