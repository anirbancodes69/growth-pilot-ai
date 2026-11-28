# Production Agent: Proposal (`proposal`)

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Status:** DOCUMENTED · **Phase:** 4

## 1. Objective
Convert qualified, interested opportunities into accurate proposals and statements of work using the tenant's pricing policy.

## 2. Responsibilities
Requirement analysis (from conversation, audit, notes), scope preparation, solution recommendation,
pricing suggestion, timeline estimation, proposal and SOW generation.

## 3. Triggers
Operator creates/confirms an opportunity (deal) after `MEETING_REQUESTED` or interested reply; operator request for revision.

## 4. Input / output
Input: `{ dealId, requirementsNotes?: string, preferredEngagement?: 'FIXED'|'T&M'|'RETAINER' }`.
Output: `{ proposalId, scope: [{ item, deliverables, assumptions, exclusions }], solution, timeline: [{ phase, durationWeeks, dependencies }], pricing: { lines: [{ item, method, amountMicros, currency, policyRuleId }], totalMicros, currency, withinPolicy: boolean, exceptions: [...] }, risks[], openQuestions[], sowDraft }`.

## 5. Tools
`crm.get_deal_context`, `knowledge.search` (tenant case studies, service descriptions), `pricing.quote`
(deterministic pricing engine from tenant rate cards/bands — the model never invents rates),
`proposals.save_draft` (INTERNAL_WRITE), `proposals.send` (CONTRACTUAL → **always approval**, owner only).

## 6. Events
Emits `PROPOSAL_CREATED`.

## 7. Rules
Prices only from `pricing.quote`; anything outside bands is a pricing exception (hard approval).
Proposals are drafts until the owner approves sending. Assumptions and exclusions always explicit.

## 8. Model & limits
Tier `deep` (quality-sensitive, low volume), effort `high`; strict per-proposal budget.

## 9. Evaluation & metrics
Rubric-graded fixtures (scope completeness, consistency with requirements, pricing-policy compliance = 100%).
Metrics: owner edit distance, win rate, time from interest to proposal.
