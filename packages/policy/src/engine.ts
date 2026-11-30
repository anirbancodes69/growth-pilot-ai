import { ACTION_CLASSES, type ActionClass, type PolicyDecisionKind } from '@growthpilot/contracts';

/** Recorded on every decision. Bump when any rule changes (docs/AUTONOMY_POLICY.md §5). */
export const POLICY_VERSION = '1.1.0';

export type AutonomyLevel = 1 | 2 | 3;
export type Jurisdiction = 'ALLOWED' | 'APPROVAL_REQUIRED' | 'PROHIBITED' | 'UNKNOWN';
export type ToolPolicy = 'default' | 'require_approval' | 'deny';

/**
 * Everything a decision depends on. The caller gathers it; the engine reads no
 * database, clock or environment, so every combination can be tested.
 */
export interface PolicyFacts {
  readonly tenantActive: boolean;
  readonly agentEnabled: boolean;
  /** The tool is in the agent version's allow-list. */
  readonly toolAllowed: boolean;
  /** The tenant has not switched the tool off. */
  readonly toolEnabled: boolean;
  readonly resourceInTenant: boolean;
  /** The platform-wide safety switch. */
  readonly externalCommunicationEnabled: boolean;
  /** About the person or organisation being contacted. */
  readonly recipient: {
    readonly suppressed: boolean;
    readonly doNotContact: boolean;
    readonly jurisdiction: Jurisdiction;
  };
  /** About asking another agent for work; null for every other action. */
  readonly delegation: {
    /** The target is one this agent may ask, and the chain is still wanted. */
    readonly allowed: boolean;
    readonly targetEnabled: boolean;
  } | null;
  readonly loopGuardTripped: boolean;
  readonly rateLimited: boolean;
  /** Money left for this work; null when no budget applies. */
  readonly budgetRemainingMicros: bigint | null;
  readonly pricingException: boolean;
  readonly sensitive: boolean;
  readonly autonomy: {
    readonly tenant: AutonomyLevel;
    readonly agent: AutonomyLevel | null;
    /** Level granted by an authorised campaign, if the action belongs to one. */
    readonly campaign: AutonomyLevel | null;
    /** Highest level this release supports. */
    readonly platformMaximum: AutonomyLevel;
  };
  readonly toolPolicy: ToolPolicy;
}

export interface PolicyInput {
  readonly actionClass: ActionClass;
  readonly facts: PolicyFacts;
}

export interface PolicyDecision {
  readonly decision: PolicyDecisionKind;
  readonly reasonCode: string;
  readonly policyIds: readonly string[];
  readonly effectiveAutonomyLevel: AutonomyLevel;
  readonly policyVersion: string;
}

interface Rule {
  readonly id: string;
  readonly reason: string;
  readonly decision: PolicyDecisionKind;
  readonly applies: (input: PolicyInput, level: AutonomyLevel) => boolean;
}

const contacts = (action: ActionClass) =>
  action === 'EXTERNAL_COMMUNICATION' || action === 'CALENDAR_WRITE';

const rule = (
  decision: PolicyDecisionKind,
  id: string,
  reason: string,
  applies: Rule['applies'],
): Rule => ({ decision, id, reason, applies });

const deny = (id: string, reason: string, applies: Rule['applies']) =>
  rule('DENY', id, reason, applies);
const approval = (id: string, reason: string, applies: Rule['applies']) =>
  rule('REQUIRE_APPROVAL', id, reason, applies);
const allow = (id: string, reason: string, applies: Rule['applies']) =>
  rule('ALLOW', id, reason, applies);

/**
 * In evaluation order; the first rule that applies decides
 * (docs/AUTONOMY_POLICY.md §4.2). All denials come before all approvals, and all
 * approvals before any permission, so no later rule can relax an earlier one.
 */
const RULES: readonly Rule[] = [
  // 1. Integrity
  deny('integrity.tenant', 'TENANT_INACTIVE', ({ facts }) => !facts.tenantActive),
  deny('integrity.agent', 'AGENT_DISABLED', ({ facts }) => !facts.agentEnabled),
  deny('integrity.tool_allowed', 'TOOL_NOT_ALLOWED', ({ facts }) => !facts.toolAllowed),
  deny('integrity.tool_enabled', 'TOOL_DISABLED', ({ facts }) => !facts.toolEnabled),
  deny('integrity.resource', 'CROSS_TENANT_RESOURCE', ({ facts }) => !facts.resourceInTenant),
  deny(
    'integrity.delegation',
    'TASK_REQUEST_NOT_ALLOWED',
    ({ facts }) => facts.delegation !== null && !facts.delegation.allowed,
  ),
  deny(
    'integrity.delegation_target',
    'TARGET_AGENT_DISABLED',
    ({ facts }) => facts.delegation !== null && !facts.delegation.targetEnabled,
  ),
  // 2. Global switches
  deny(
    'switch.external_communication',
    'EXTERNAL_COMMUNICATION_DISABLED',
    ({ actionClass, facts }) =>
      actionClass === 'EXTERNAL_COMMUNICATION' && !facts.externalCommunicationEnabled,
  ),
  // 3. Hard denials
  deny(
    'deny.suppressed',
    'SUPPRESSED_RECIPIENT',
    ({ actionClass, facts }) => contacts(actionClass) && facts.recipient.suppressed,
  ),
  deny(
    'deny.do_not_contact',
    'DO_NOT_CONTACT',
    ({ actionClass, facts }) => contacts(actionClass) && facts.recipient.doNotContact,
  ),
  deny('deny.loop_guard', 'LOOP_GUARD', ({ facts }) => facts.loopGuardTripped),
  deny(
    'deny.budget',
    'BUDGET_EXHAUSTED',
    ({ facts }) => facts.budgetRemainingMicros !== null && facts.budgetRemainingMicros <= 0n,
  ),
  deny('deny.rate_limit', 'RATE_LIMITED', ({ facts }) => facts.rateLimited),
  deny('deny.tool_policy', 'TOOL_DENIED_BY_POLICY', ({ facts }) => facts.toolPolicy === 'deny'),
  deny(
    'deny.jurisdiction',
    'JURISDICTION_PROHIBITED',
    ({ actionClass, facts }) =>
      contacts(actionClass) && facts.recipient.jurisdiction === 'PROHIBITED',
  ),
  // 4. Hard approvals: no configuration can relax these
  approval('approval.financial', 'HARD_RULE_FINANCIAL', (i) => i.actionClass === 'FINANCIAL'),
  approval('approval.contractual', 'HARD_RULE_CONTRACTUAL', (i) => i.actionClass === 'CONTRACTUAL'),
  approval(
    'approval.irreversible',
    'HARD_RULE_IRREVERSIBLE',
    (i) => i.actionClass === 'IRREVERSIBLE',
  ),
  approval('approval.pricing', 'HARD_RULE_PRICING_EXCEPTION', (i) => i.facts.pricingException),
  approval('approval.sensitive', 'HARD_RULE_SENSITIVE', (i) => i.facts.sensitive),
  // 5. Jurisdiction
  approval(
    'approval.jurisdiction',
    'JURISDICTION_REQUIRES_APPROVAL',
    ({ actionClass, facts }) => contacts(actionClass) && facts.recipient.jurisdiction !== 'ALLOWED',
  ),
  // 6. Tenant restrictions, then autonomy
  approval(
    'approval.tool_policy',
    'TOOL_REQUIRES_APPROVAL',
    ({ facts }) => facts.toolPolicy === 'require_approval',
  ),
  allow(
    'autonomy.internal',
    'INTERNAL_ACTION',
    (i) => i.actionClass === 'INTERNAL_READ' || i.actionClass === 'INTERNAL_WRITE',
  ),
  allow('autonomy.external_read', 'EXTERNAL_READ', (i) => i.actionClass === 'EXTERNAL_READ'),
  // Level 2 for communication exists only through an authorised campaign.
  allow(
    'autonomy.campaign',
    'CAMPAIGN_AUTHORISED',
    ({ actionClass, facts }, level) =>
      actionClass === 'EXTERNAL_COMMUNICATION' && level >= 2 && (facts.autonomy.campaign ?? 1) >= 2,
  ),
  approval(
    'autonomy.communication',
    'COMMUNICATION_NOT_AUTHORISED',
    (i) => i.actionClass === 'EXTERNAL_COMMUNICATION',
  ),
  allow(
    'autonomy.calendar',
    'ADVANCED_AUTONOMY',
    (i, level) => i.actionClass === 'CALENDAR_WRITE' && level >= 3,
  ),
  approval(
    'autonomy.calendar_approval',
    'CALENDAR_REQUIRES_APPROVAL',
    (i) => i.actionClass === 'CALENDAR_WRITE',
  ),
];

const LEVELS: readonly unknown[] = [1, 2, 3];

/** The most restrictive of the configured levels. */
export function effectiveAutonomy({ autonomy }: PolicyFacts): AutonomyLevel {
  return Math.min(
    autonomy.platformMaximum,
    autonomy.tenant,
    autonomy.agent ?? autonomy.tenant,
  ) as AutonomyLevel;
}

function validFacts({ autonomy }: PolicyFacts): boolean {
  return (
    LEVELS.includes(autonomy.tenant) &&
    LEVELS.includes(autonomy.platformMaximum) &&
    (autonomy.agent === null || LEVELS.includes(autonomy.agent)) &&
    (autonomy.campaign === null || LEVELS.includes(autonomy.campaign))
  );
}

/** Decides one action. Anything no rule permits is denied. */
export function evaluate(input: PolicyInput): PolicyDecision {
  const outcome = (
    decision: PolicyDecisionKind,
    reasonCode: string,
    policyId: string,
    effectiveAutonomyLevel: AutonomyLevel,
  ): PolicyDecision => ({
    decision,
    reasonCode,
    policyIds: [policyId],
    effectiveAutonomyLevel,
    policyVersion: POLICY_VERSION,
  });

  if (!ACTION_CLASSES.includes(input.actionClass) || !validFacts(input.facts)) {
    return outcome('DENY', 'INVALID_REQUEST', 'default.invalid', 1);
  }
  const level = effectiveAutonomy(input.facts);
  const matched = RULES.find((candidate) => candidate.applies(input, level));
  return matched
    ? outcome(matched.decision, matched.reason, matched.id, level)
    : outcome('DENY', 'NO_RULE_PERMITS', 'default.deny', level);
}
