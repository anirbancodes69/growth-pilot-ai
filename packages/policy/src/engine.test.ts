import { ACTION_CLASSES, type ActionClass, type PolicyDecisionKind } from '@growthpilot/contracts';
import { describe, expect, it } from 'vitest';

import { evaluate, type AutonomyLevel, type PolicyFacts } from './engine.js';

/** A situation in which nothing restricts the action. */
const open: PolicyFacts = {
  tenantActive: true,
  agentEnabled: true,
  toolAllowed: true,
  toolEnabled: true,
  resourceInTenant: true,
  externalCommunicationEnabled: true,
  recipient: { suppressed: false, doNotContact: false, jurisdiction: 'ALLOWED' },
  delegation: null,
  loopGuardTripped: false,
  rateLimited: false,
  budgetRemainingMicros: 1n,
  pricingException: false,
  sensitive: false,
  autonomy: { tenant: 1, agent: null, campaign: null, platformMaximum: 3 },
  toolPolicy: 'default',
};

type Change = Partial<Omit<PolicyFacts, 'recipient' | 'autonomy'>> & {
  recipient?: Partial<PolicyFacts['recipient']>;
  autonomy?: Partial<PolicyFacts['autonomy']>;
};

const facts = (change: Change = {}): PolicyFacts => ({
  ...open,
  ...change,
  recipient: { ...open.recipient, ...change.recipient },
  autonomy: { ...open.autonomy, ...change.autonomy },
});

const decide = (actionClass: ActionClass, change?: Change) =>
  evaluate({ actionClass, facts: facts(change) });

describe('default behaviour at level 1', () => {
  it.each<[ActionClass, PolicyDecisionKind]>([
    ['INTERNAL_READ', 'ALLOW'],
    ['INTERNAL_WRITE', 'ALLOW'],
    ['EXTERNAL_READ', 'ALLOW'],
    ['EXTERNAL_COMMUNICATION', 'REQUIRE_APPROVAL'],
    ['CALENDAR_WRITE', 'REQUIRE_APPROVAL'],
    ['FINANCIAL', 'REQUIRE_APPROVAL'],
    ['CONTRACTUAL', 'REQUIRE_APPROVAL'],
    ['IRREVERSIBLE', 'REQUIRE_APPROVAL'],
  ])('%s → %s', (actionClass, decision) => {
    expect(decide(actionClass).decision).toBe(decision);
  });
});

describe('denials', () => {
  it.each<[string, Change, ActionClass]>([
    ['TENANT_INACTIVE', { tenantActive: false }, 'INTERNAL_READ'],
    ['AGENT_DISABLED', { agentEnabled: false }, 'INTERNAL_READ'],
    ['TOOL_NOT_ALLOWED', { toolAllowed: false }, 'INTERNAL_READ'],
    ['TOOL_DISABLED', { toolEnabled: false }, 'INTERNAL_READ'],
    ['CROSS_TENANT_RESOURCE', { resourceInTenant: false }, 'INTERNAL_READ'],
    [
      'EXTERNAL_COMMUNICATION_DISABLED',
      { externalCommunicationEnabled: false },
      'EXTERNAL_COMMUNICATION',
    ],
    ['SUPPRESSED_RECIPIENT', { recipient: { suppressed: true } }, 'EXTERNAL_COMMUNICATION'],
    ['DO_NOT_CONTACT', { recipient: { doNotContact: true } }, 'CALENDAR_WRITE'],
    [
      'TASK_REQUEST_NOT_ALLOWED',
      { delegation: { allowed: false, targetEnabled: true } },
      'INTERNAL_WRITE',
    ],
    [
      'TARGET_AGENT_DISABLED',
      { delegation: { allowed: true, targetEnabled: false } },
      'INTERNAL_WRITE',
    ],
    ['LOOP_GUARD', { loopGuardTripped: true }, 'INTERNAL_WRITE'],
    ['BUDGET_EXHAUSTED', { budgetRemainingMicros: 0n }, 'EXTERNAL_READ'],
    ['BUDGET_EXHAUSTED', { budgetRemainingMicros: -1n }, 'FINANCIAL'],
    ['RATE_LIMITED', { rateLimited: true }, 'EXTERNAL_READ'],
    ['TOOL_DENIED_BY_POLICY', { toolPolicy: 'deny' }, 'INTERNAL_READ'],
    [
      'JURISDICTION_PROHIBITED',
      { recipient: { jurisdiction: 'PROHIBITED' } },
      'EXTERNAL_COMMUNICATION',
    ],
  ])('%s', (reasonCode, change, actionClass) => {
    expect(decide(actionClass, change)).toMatchObject({ decision: 'DENY', reasonCode });
  });

  it('does not apply recipient rules to actions that contact nobody', () => {
    expect(
      decide('INTERNAL_WRITE', {
        externalCommunicationEnabled: false,
        recipient: { suppressed: true, jurisdiction: 'PROHIBITED' },
      }).decision,
    ).toBe('ALLOW');
  });

  it('ignores budgets where none applies', () => {
    expect(decide('INTERNAL_READ', { budgetRemainingMicros: null }).decision).toBe('ALLOW');
  });
});

describe('communication autonomy', () => {
  const level = (
    tenant: AutonomyLevel,
    agent: AutonomyLevel | null,
    campaign: AutonomyLevel | null,
  ) => decide('EXTERNAL_COMMUNICATION', { autonomy: { tenant, agent, campaign } });

  it('allows sending only with an authorised campaign within tenant and agent ceilings', () => {
    expect(level(2, null, 2)).toMatchObject({
      decision: 'ALLOW',
      reasonCode: 'CAMPAIGN_AUTHORISED',
    });
    expect(level(2, null, null).decision).toBe('REQUIRE_APPROVAL');
    expect(level(1, null, 2).decision).toBe('REQUIRE_APPROVAL');
    expect(level(3, 1, 2).decision).toBe('REQUIRE_APPROVAL');
    expect(level(3, null, null).decision).toBe('REQUIRE_APPROVAL');
  });

  it('is capped by what the release supports', () => {
    expect(
      decide('EXTERNAL_COMMUNICATION', {
        autonomy: { tenant: 3, campaign: 3, platformMaximum: 1 },
      }),
    ).toMatchObject({ decision: 'REQUIRE_APPROVAL', effectiveAutonomyLevel: 1 });
  });

  it.each(['UNKNOWN', 'APPROVAL_REQUIRED'] as const)(
    'requires approval when the jurisdiction is %s',
    (jurisdiction) => {
      expect(
        decide('EXTERNAL_COMMUNICATION', {
          autonomy: { tenant: 3, campaign: 3 },
          recipient: { jurisdiction },
        }).decision,
      ).toBe('REQUIRE_APPROVAL');
    },
  );

  it('books meetings unattended only at level 3', () => {
    expect(decide('CALENDAR_WRITE', { autonomy: { tenant: 2 } }).decision).toBe('REQUIRE_APPROVAL');
    expect(decide('CALENDAR_WRITE', { autonomy: { tenant: 3 } }).decision).toBe('ALLOW');
  });
});

describe('invalid requests', () => {
  it.each([
    ['an unknown action class', { actionClass: 'TELEPORT' as ActionClass, facts: open }],
    [
      'an out-of-range level',
      { actionClass: 'INTERNAL_READ' as const, facts: facts({ autonomy: { tenant: 4 as never } }) },
    ],
    [
      'a missing level',
      {
        actionClass: 'INTERNAL_READ' as const,
        facts: facts({ autonomy: { platformMaximum: undefined as never } }),
      },
    ],
  ])('denies %s', (_label, input) => {
    expect(evaluate(input)).toMatchObject({ decision: 'DENY', reasonCode: 'INVALID_REQUEST' });
  });
});

// Exhaustive properties over every combination of the facts that can change a
// decision (SEC-AC-5). The engine is pure, so enumeration is complete.
describe('properties over every combination', () => {
  const rank: Record<PolicyDecisionKind, number> = { DENY: 0, REQUIRE_APPROVAL: 1, ALLOW: 2 };
  const levels = [1, 2, 3] as const;
  const optional = [null, 1, 2, 3] as const;
  const toolPolicies = ['default', 'require_approval', 'deny'] as const;
  const jurisdictions = ['ALLOWED', 'APPROVAL_REQUIRED', 'PROHIBITED', 'UNKNOWN'] as const;

  /** Restrictions that can be switched on independently. */
  const restrictions: Change[] = [
    { tenantActive: false },
    { agentEnabled: false },
    { toolEnabled: false },
    { externalCommunicationEnabled: false },
    { recipient: { suppressed: true } },
    { delegation: { allowed: false, targetEnabled: true } },
    { delegation: { allowed: true, targetEnabled: false } },
    { loopGuardTripped: true },
    { budgetRemainingMicros: 0n },
    { pricingException: true },
    { sensitive: true },
  ];

  const hardApproval = new Set<ActionClass>(['FINANCIAL', 'CONTRACTUAL', 'IRREVERSIBLE']);

  it('never relaxes a hard rule or a restriction', { timeout: 60_000 }, () => {
    const violations: string[] = [];
    let evaluated = 0;
    for (const actionClass of ACTION_CLASSES)
      for (const tenant of levels)
        for (const agent of optional)
          for (const campaign of optional)
            for (const toolPolicy of toolPolicies)
              for (const jurisdiction of jurisdictions) {
                const base = facts({
                  autonomy: { tenant, agent, campaign },
                  toolPolicy,
                  recipient: { jurisdiction },
                });
                const baseline = evaluate({ actionClass, facts: base });
                evaluated += 1;
                const where = `${actionClass} t${String(tenant)} a${String(agent)} c${String(campaign)} ${toolPolicy} ${jurisdiction}`;
                if (hardApproval.has(actionClass) && baseline.decision === 'ALLOW') {
                  violations.push(`hard rule allowed: ${where}`);
                }
                if (toolPolicy !== 'default' && baseline.decision === 'ALLOW') {
                  violations.push(`tool restriction ignored: ${where}`);
                }
                if (
                  actionClass === 'EXTERNAL_COMMUNICATION' &&
                  baseline.decision === 'ALLOW' &&
                  !(
                    tenant >= 2 &&
                    (agent ?? tenant) >= 2 &&
                    (campaign ?? 1) >= 2 &&
                    jurisdiction === 'ALLOWED'
                  )
                ) {
                  violations.push(`unauthorised send: ${where}`);
                }
                // Adding any restriction never makes the outcome more permissive.
                for (const restriction of restrictions) {
                  const restricted = evaluate({
                    actionClass,
                    facts: {
                      ...base,
                      ...restriction,
                      recipient: { ...base.recipient, ...restriction.recipient },
                      autonomy: base.autonomy,
                    },
                  });
                  evaluated += 1;
                  if (rank[restricted.decision] > rank[baseline.decision]) {
                    violations.push(`${Object.keys(restriction)[0] ?? ''} relaxed ${where}`);
                  }
                  if (
                    (restriction.pricingException || restriction.sensitive) &&
                    restricted.decision === 'ALLOW'
                  ) {
                    violations.push(`sensitive or pricing allowed: ${where}`);
                  }
                }
                // Lowering any autonomy level never makes the outcome more permissive.
                for (const lower of [
                  { tenant: 1 as const },
                  { agent: 1 as const },
                  { campaign: 1 as const },
                  { platformMaximum: 1 as const },
                ]) {
                  const lowered = evaluate({
                    actionClass,
                    facts: { ...base, autonomy: { ...base.autonomy, ...lower } },
                  });
                  evaluated += 1;
                  if (rank[lowered.decision] > rank[baseline.decision]) {
                    violations.push(`lowering ${Object.keys(lower)[0] ?? ''} relaxed ${where}`);
                  }
                }
              }
    expect(violations.slice(0, 10)).toEqual([]);
    expect(evaluated).toBeGreaterThan(50_000);
  });
});
