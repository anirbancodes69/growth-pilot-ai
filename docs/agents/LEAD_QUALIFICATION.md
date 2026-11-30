# Production Agent: Lead Qualification (`lead_qualification`)

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Status:** DOCUMENTED · **Phase:** 2, after the MVP (DI-D)

Common model: [../AGENT_ARCHITECTURE.md](../AGENT_ARCHITECTURE.md).

## 1. Objective
Decide which prospects are worth pursuing, with a transparent, evidence-linked score the operator can audit and override.

## 2. Triggers
`WEBSITE_AUDIT_COMPLETED`; `PROSPECT_DISCOVERED` when `qualifyWithoutAudit=true`; operator re-score request; Phase 5 scheduled re-scoring (Batch API).

## 3. Input
```ts
{ leadId: string; scoringConfigVersion: string /* tenant scoring weights snapshot */ }
```

## 4. Scoring model
Score = Σ(weight × component value) over components with known values, normalised to 0–100, with a
confidence measure based on how many components are `unknown`.

| Component | Example signals (evidence required) | Default weight |
|---|---|---|
| `service_fit` | Audit findings mapped to tenant services | 0.30 |
| `need_severity` | Count/severity of CRITICAL/MAJOR findings | 0.20 |
| `buying_signals` | Hiring for web/dev roles, new locations, outdated booking, recent funding/news (from permitted sources) | 0.15 |
| `budget_indicators` | Business size band, multiple locations, premium services, paid ads presence | 0.15 |
| `reachability` | Public business contact point exists; jurisdiction allows outreach | 0.10 |
| `segment_priority` | Tenant ICP match (industry, geography) | 0.10 |

Weights are tenant configuration (versioned). Components without evidence must be `unknown` (value
`null`) — the output schema rejects a numeric value without `evidenceIds`.

Tiers: **A** ≥ 75 and confidence ≥ 0.6; **B** 50–74; **C** < 50; `NEEDS_REVIEW` when confidence < 0.4
or conflicting evidence. Hard disqualifiers (decision `DISQUALIFIED`, `reasonCodes`): suppression,
out-of-market jurisdiction, existing client, competitor, closed business.

## 5. Output
```ts
{ decision: 'QUALIFIED'|'DISQUALIFIED'|'NEEDS_REVIEW'; score: number|null; tier: 'A'|'B'|'C'|null; confidence: number;
  components: Array<{ key: string; value: number|null; weight: number; rationale: string; evidenceIds: string[] }>;
  reasonCodes: string[]; summary: string /* ≤ 600 chars, for the operator */ }
```

## 6. Tools
`crm.get_lead_context` (INTERNAL_READ: company, audit, contacts, evidence), `search.web` (EXTERNAL_READ,
optional for buying signals, budget-capped), `evidence.record`, `crm.save_qualification`
(INTERNAL_WRITE; lead stage → `QUALIFIED`/`DISQUALIFIED`/`IN_REVIEW`). Scoring arithmetic is done by
code (`scoring.compute`), not by the model — the model proposes component values with evidence.

## 7. Events
Emits `LEAD_QUALIFIED` or `LEAD_DISQUALIFIED`.

## 8. Human review (MVP criterion 12)
Qualified leads appear in the review queue; operator **accepts**, **rejects** or **overrides** (tier/score)
with a mandatory reason → `leads.review_status`, `audit_logs`. Overrides feed the eval dataset and,
from Phase 5, Growth Analyst calibration (as proposals, not automatic weight changes).

## 9. Model & limits
Tier `standard`, effort `medium`; timeout 5 min; per-execution cost cap. Bulk re-scoring via Batch API (Phase 5).

## 10. Evaluation & metrics
Operator-labelled set: tier agreement, false-A rate; "unknown" discipline; stability under evidence
order permutation. Metrics: A/B/C distribution, override rate, A-tier → reply/meeting conversion (Phase 3+).
