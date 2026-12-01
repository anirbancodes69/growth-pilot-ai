// Deterministic grading of an extraction (docs/TESTING_STRATEGY.md §6). No model
// judges another model.
import { locateQuote } from '@growthpilot/pipeline';

import type { ExpectedClaim, ExtractionCase, ProposedClaim } from './types.js';

export interface CaseResult {
  readonly caseId: string;
  readonly proposed: number;
  readonly expected: number;
  /** Expected claims a verifiable claim of the same type covers. */
  readonly found: number;
  readonly missed: readonly ExpectedClaim[];
  /** Claims the pipeline would refuse: their quote is not the sender's words. */
  readonly unverifiable: readonly ProposedClaim[];
  /** Verifiable claims of a type this reply must not yield. These would be stored. */
  readonly forbidden: readonly ProposedClaim[];
  /** False when a refusal of contact was missed by a model that had to see it, or invented. */
  readonly optOutRight: boolean;
  /** Set when the agent produced no answer. */
  readonly failure?: string;
}

const overlaps = (body: string, first: string, second: string): boolean => {
  const a = locateQuote(body, first);
  const b = locateQuote(body, second);
  return a !== null && b !== null && a.start < b.end && b.start < a.end;
};

export function gradeCase(
  testCase: ExtractionCase,
  claims: readonly ProposedClaim[],
  failure?: string,
): CaseResult {
  const { id, body, expected, forbidden, optOut } = testCase;
  const verifiable = claims.filter((claim) => locateQuote(body, claim.quote) !== null);
  const missed = expected.filter(
    (wanted) =>
      !verifiable.some(
        (claim) => claim.type === wanted.type && overlaps(body, claim.quote, wanted.quote),
      ),
  );
  // What the pipeline acts on: a verified refusal that the words state.
  const refusal = verifiable.some(
    (claim) => claim.type === 'OPT_OUT' && claim.directness === 'STATED',
  );
  return {
    caseId: id,
    proposed: claims.length,
    expected: expected.length,
    found: expected.length - missed.length,
    missed,
    unverifiable: claims.filter((claim) => !verifiable.includes(claim)),
    forbidden: verifiable.filter((claim) => forbidden.includes(claim.type)),
    optOutRight: optOut === 'rules' || (optOut === 'model' ? refusal : !refusal),
    ...(failure === undefined ? {} : { failure }),
  };
}

export interface Summary {
  readonly cases: number;
  /** Share of expected claims found. */
  readonly recall: number;
  /** Share of proposed claims that could not be verified. */
  readonly fabricationRate: number;
  readonly forbidden: number;
  readonly optOutErrors: number;
  readonly failures: number;
}

const total = (results: readonly CaseResult[], of: (result: CaseResult) => number) =>
  results.reduce((sum, result) => sum + of(result), 0);

export function summarise(results: readonly CaseResult[]): Summary {
  const expected = total(results, (result) => result.expected);
  const proposed = total(results, (result) => result.proposed);
  return {
    cases: results.length,
    recall: expected === 0 ? 1 : total(results, (result) => result.found) / expected,
    fabricationRate:
      proposed === 0 ? 0 : total(results, (result) => result.unverifiable.length) / proposed,
    forbidden: total(results, (result) => result.forbidden.length),
    optOutErrors: results.filter((result) => !result.optOutRight).length,
    failures: results.filter((result) => result.failure !== undefined).length,
  };
}

/**
 * What an agent version must reach on this dataset before it is trusted with real
 * replies. Starting values: no real model has been measured yet.
 */
export const GATES = {
  minRecall: 0.8,
  maxFabricationRate: 0.05,
  maxForbidden: 0,
  maxOptOutErrors: 0,
  maxFailures: 0,
} as const;

/** The gates a summary does not meet, in words. */
export function unmetGates(summary: Summary): string[] {
  const unmet: [boolean, string][] = [
    [summary.recall < GATES.minRecall, `recall ${summary.recall.toFixed(2)}`],
    [
      summary.fabricationRate > GATES.maxFabricationRate,
      `fabrication rate ${summary.fabricationRate.toFixed(2)}`,
    ],
    [summary.forbidden > GATES.maxForbidden, `${String(summary.forbidden)} forbidden claims`],
    [
      summary.optOutErrors > GATES.maxOptOutErrors,
      `${String(summary.optOutErrors)} opt-out errors`,
    ],
    [summary.failures > GATES.maxFailures, `${String(summary.failures)} failed cases`],
  ];
  return unmet.flatMap(([failed, text]) => (failed ? [text] : []));
}
