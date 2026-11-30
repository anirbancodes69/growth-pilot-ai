# GrowthPilot AI — Autonomy & Policy Engine

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Status:** policy engine, Tool Gateway and approval resolution IMPLEMENTED (GP-1.15, 1.19); campaigns and recipient rules DOCUMENTED; the suppression list is recorded but not yet read by the gateway · **Authoritative for:** autonomy levels, approval requirements, policy engine semantics

Related: [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) §4 · [SECURITY.md](SECURITY.md) · [ORCHESTRATION.md](ORCHESTRATION.md) · [ADR-0008](decisions/0008-central-policy-engine.md)

## 1. Principle

Autonomy is **granted by configuration and enforced in code**. Prompts describe policy to the model
so it behaves sensibly, but no permission depends on the model obeying a prompt. The policy engine
(`packages/policy`) is a pure, deterministic TypeScript module evaluated by the Tool Gateway before
every tool call and by the Task Service before every task creation.

## 2. Autonomy levels

| Level | Name | Agents may, without per-action approval… | Status |
|---|---|---|---|
| **L1** | Independent internal execution | Research, analyse, score leads, update authorised CRM records, generate internal reports, prepare drafts, coordinate internal tasks, perform budgeted `EXTERNAL_READ` | **Default for all tenants.** Phase 1+ |
| **L2** | Conditional execution | Everything in L1, plus execute *pre-authorised* workflows — e.g. send messages within an **authorised campaign** — inside budgets, segment/scope boundaries, communication rules, tool permissions, rate limits and business policies | Available Phase 3 per campaign; requires explicit owner authorisation |
| **L3** | Advanced autonomy | Manage broader BD operations (e.g. start campaigns for newly discovered segments, schedule follow-ups, book meetings) within explicit tenant policies | Phase 5, behind a feature flag; off by default |

### Hard rules (all levels, cannot be configured away)

Human approval is **always** required for:

- `FINANCIAL` — payments, purchases, subscriptions, spend commitments.
- `CONTRACTUAL` — sending a binding offer, accepting terms, signing.
- Pricing exceptions (any price outside the tenant's pricing policy bands).
- `IRREVERSIBLE` — deleting business records, overriding suppression, bulk destructive operations.
- Sensitive interactions — messages classified as complaint, legal, data-subject request, or
  distress; any reply to a contact who asked not to be contacted (this is *blocked*, not approvable).

And always **denied**:

- Contacting a suppressed contact, address or domain (`suppression_list`; the policy fact `do_not_contact` is a contact entry).
- External communication while the global switch `EXTERNAL_COMMUNICATION_ENABLED=false` (default in dev/test).
- Any tool not in the agent's version allow-list; any cross-tenant resource.
- Exceeding budgets, rate limits or loop guards.

### Initial deployment defaults

Until a campaign is explicitly authorised, every `EXTERNAL_COMMUNICATION` action requires approval.
L2 is never inferred; it is granted by an owner action recorded in `campaigns.authorisation`
(scope: segment, lead filter, channel, templates/claims allowed, daily send cap, schedule window,
expiry) and audit-logged.

## 3. Configuration scopes and resolution

Autonomy can be set at five scopes. The **effective** permission is the *most restrictive* across scopes:

```
effective = min( tenant.default_autonomy_level,
                 tenant_agent_configs.autonomy_level  ?? tenant level,
                 workflow/campaign authorisation level ?? L1,
                 tool policy (per tool, per tenant)     ,
                 action-level rule (action class + hard rules) )
```

A lower scope can only **restrict**, never escalate beyond a higher scope — except that a campaign
authorisation is the only way to reach L2 for communication, and it is itself bounded by the tenant and agent ceilings.

## 4. Policy engine

### 4.1 Input / output

```ts
type ActionRequest = {
  tenantId: string;
  subject: { kind: 'agent'; agentKey: string; agentVersion: string; executionId: string }
         | { kind: 'user'; userId: string; role: Role }
         | { kind: 'system'; component: string };
  action: { toolKey: string; actionClass: ActionClass; operation: string };
  resource: { type: EntityType; id?: string; attributes: Record<string, unknown> }; // e.g. recipient domain, country
  context: { workflowRunId?: string; campaignId?: string; depth: number;
             budget: { runRemainingMicros: number; tenantRemainingMicros: number };
             now: string };
};

type PolicyDecision = {
  decision: 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL';
  reasonCode: string;          // e.g. 'HARD_RULE_FINANCIAL', 'SUPPRESSED_RECIPIENT', 'CAMPAIGN_AUTHORISED'
  policyIds: string[];         // rules that contributed
  effectiveAutonomyLevel: 1 | 2 | 3;
  obligations?: Array<{ kind: 'RATE_LIMIT' | 'ADD_UNSUBSCRIBE' | 'REDACT_PII'; params: unknown }>;
};
```

### 4.2 Evaluation order (first terminal result wins)

1. **Integrity:** tenant active; subject valid; tool in agent allow-list; resource belongs to tenant → else `DENY`.
2. **Global switches:** e.g. external communication disabled → `DENY`.
3. **Hard denies:** suppression, do-not-contact, loop guard, budget, rate limit → `DENY`.
4. **Hard approvals:** FINANCIAL, CONTRACTUAL, IRREVERSIBLE, pricing exception, sensitive → `REQUIRE_APPROVAL`.
5. **Jurisdiction rules** (communication): recipient country/type rules from the tenant's compliance
   profile (e.g. consumer vs business recipient; consent requirement) → `DENY` or `REQUIRE_APPROVAL`.
6. **Autonomy rules:** compare action class with effective level and campaign authorisation → `ALLOW` or `REQUIRE_APPROVAL`.
7. **Default:** `DENY` (anything unmatched).

Every evaluation writes a `policy_decisions` row. The engine has no I/O of its own: callers load the
facts (suppression hit, budget remaining, campaign authorisation) and pass them in, which makes the
engine exhaustively unit-testable (table-driven tests per rule; property tests for "never escalates").

**As built (`packages/policy`, `ToolGateway` in `packages/control-plane`):**

- Rules are one ordered list: every denial precedes every approval, which precedes every permission.
  So a prohibited jurisdiction is a denial, and a tenant tool restriction is checked before autonomy.
- `ActionRequest` is reduced to what decides: the action class plus facts gathered by the caller.
- The highest level this release supports is **1**; levels 2 and 3 cannot take effect.
- A suppression list exists (GP-2.19) but the gateway does not read it yet (DI-4), and no jurisdiction
  source exists, so the gateway still treats every recipient as suppressed: **no agent can
  contact anyone** until Phase 3, even with the global switch on.
- Not yet sourced, so never raised: rate limits, pricing exceptions and sensitive-interaction flags.
- Decisions cover tool calls, including `tasks.request`: the target must be in the agent's
  `mayRequest` list and enabled, and the depth, cycle and task-count guards must pass
  (`TASK_REQUEST_NOT_ALLOWED`, `TARGET_AGENT_DISABLED`, `LOOP_GUARD`; policy version 1.1.0). A
  subscription refused by the same guards records a `DENY` decision. Operator-created tasks are
  governed by role permissions and the Task Service's validation.
- A recorded call that is about to run again (after approval or interruption) is decided again; an
  approval is bound to the payload hash and never overrides a denial that applies now.
- Only an owner may decide `FINANCIAL`, `CONTRACTUAL`, `IRREVERSIBLE` and pricing-exception
  approvals; operators and administrators may decide the others.
- A recorded call answers only the same tool and input; a reused call ID with anything else is refused.
- An interrupted or timed-out call with effects that is not idempotent is **never repeated**: the task
  fails for a person to check.

### 4.3 Jurisdiction compliance profile

Encoded as data per tenant (country → rules) with conservative defaults. Examples of the *kind* of
rule (to be legally reviewed — OD-007; this is not legal advice):

| Market | Default rule sketch |
|---|---|
| US | Business email allowed with accurate sender identity, physical address, working opt-out honoured promptly (CAN-SPAM) |
| UK | Corporate-subscriber B2B email permitted with identification + opt-out (PECR); sole traders/partnerships treated as individuals → consent required; GDPR legitimate-interest assessment recorded |
| EU/EEA | Country-specific; several member states require prior consent even for B2B → default **REQUIRE_APPROVAL with consent evidence** or DENY per country |
| Australia | Spam Act 2003: consent (express or inferred, e.g. conspicuously published business address relevant to the message) + identification + unsubscribe |
| India | DPDP Act 2023 obligations for personal data; default to business-generic contact points and approval |

### 4.4 Approval UX requirements

Approvals show: the exact action payload (e.g. full email with recipient), the agent and version,
the evidence used, the policy reason, cost so far, and the consequences of approve/reject. Approving
is bound to the payload hash ([AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md) §8).

## 5. Change management for policy

Policy rule changes are code changes: ADR or PR description stating the rule, tests for allow/deny
cases, security review, and a version bump of the policy bundle (`POLICY_VERSION`) recorded on every decision.
