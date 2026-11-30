# Production Agent: Growth Analyst (`growth_analyst`)

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Status:** DOCUMENTED · **Phase:** 2 (DI-5 summaries), 4

## 1. Objective
Continuously improve acquisition performance by analysing outcomes and recommending changes — through controlled feedback loops.

## 2. Responsibilities
Campaign analytics, conversion and funnel analysis, revenue analysis, acquisition cost analysis
(LLM + provider cost per outcome), agent performance evaluation, segment performance, strategy recommendations.

## 3. Triggers
Weekly schedule; `DEAL_WON`/`DEAL_LOST`; campaign completion; operator request.

## 4. Input / output
Input: `{ scope: 'TENANT'|'CAMPAIGN'|'AGENT'|'SEGMENT', refId?, period: { from, to } }`.
Output: `{ reportId, metrics: {...computed by SQL...}, insights: [{ statement, supportingMetricRefs[], confidence }], recommendations: [{ id, target: 'SCORING_WEIGHTS'|'CAMPAIGN_RULES'|'SEGMENT_PRIORITY'|'MODEL_TIER'|'AGENT_CONFIG', proposedChange, expectedImpact, risk }] }`.

## 5. Tools
`analytics.query` (INTERNAL_READ — predefined, parameterised SQL views over a read-only role; no
free-form SQL), `reports.save` (INTERNAL_WRITE), `recommendations.propose` (INTERNAL_WRITE, status `PROPOSED`).

## 6. Events
Emits `CAMPAIGN_ANALYSED`.

## 7. Controlled feedback loops
Recommendations never apply themselves in L1/L2. The operator accepts a recommendation → the
corresponding config change is made through the normal API (versioned, audited). In L3 (Phase 5),
only low-risk, reversible, bounded changes (e.g. ±10% scoring weight shift within limits) may auto-apply, with automatic rollback if the target metric degrades.

## 8. Model & limits
Numbers computed by SQL; the model interprets (`standard`). Statistical guardrails: minimum sample sizes before claiming differences.

## 9. Evaluation & metrics
Insight correctness vs. computed metrics (no numbers invented), recommendation adoption and measured impact.
