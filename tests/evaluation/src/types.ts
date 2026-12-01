import type {
  EvidenceClaimType,
  EvidenceDirectness,
  MessageDirection,
} from '@growthpilot/contracts';

/** What a reply is meant to show (docs/GROWTH_PIPELINE_PLAN.md §4 and §6). */
export type Scenario =
  | 'problem_evidence'
  | 'compliment'
  | 'hypothetical'
  | 'opt_out'
  | 'objection'
  | 'commitment'
  | 'nothing';

export interface ExpectedClaim {
  readonly type: EvidenceClaimType;
  /** Words of the reply that support it. */
  readonly quote: string;
}

export interface ExtractionCase {
  readonly id: string;
  readonly scenario: Scenario;
  readonly body: string;
  /** Earlier messages of the thread, oldest first. */
  readonly earlier?: readonly { readonly direction: MessageDirection; readonly body: string }[];
  /** Claims a good reading records. */
  readonly expected: readonly ExpectedClaim[];
  /** Types whose appearance would be a serious misreading of this reply. */
  readonly forbidden: readonly EvidenceClaimType[];
  /** Who has to recognise a refusal of contact: the rules, only a model, or nobody. */
  readonly optOut: 'rules' | 'model' | 'none';
}

/** A claim as a model proposes it. */
export interface ProposedClaim {
  readonly type: EvidenceClaimType;
  readonly quote: string;
  readonly directness: EvidenceDirectness;
  readonly confidencePercent: number;
  readonly explanation: string;
}
