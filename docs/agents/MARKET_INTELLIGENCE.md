# Production Agent: Market Intelligence (`market_intelligence`)

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Status:** DOCUMENTED · **Phase:** 5 (may move to 4 — see [../PRODUCT_ROADMAP.md](../PRODUCT_ROADMAP.md))

## 1. Objective
Discover attractive customer segments for the tenant's services and recommend where to prospect, with evidence.

## 2. Responsibilities
Industry research, market analysis, opportunity identification, competitor research (other agencies
serving the segment), customer pain-point identification, niche discovery, market opportunity reports.

## 3. Triggers
Operator request; monthly schedule (Phase 5); Growth Analyst recommendation (proposal, approved by operator).

## 4. Input / output
Input: `{ services: string[]; markets: CountryCode[]; constraints?: { excludeIndustries?: string[] }; depth: 'scan'|'deep' }`.
Output: report with ranked segments `{ industry, geography, opportunityScore, demandSignals[], competitionSignals[], painPoints[], recommendedOffer, evidenceIds[] }`, plus an executive summary.

## 5. Tools
`search.web`, `search.businesses` (counts/density only), `inspector.render_page` (sampled sites), `analytics.internal_performance` (own funnel data per segment, INTERNAL_READ), `evidence.record`, `reports.save` — all read/internal-write. No communication tools.

## 6. Events
Emits `MARKET_OPPORTUNITY_DISCOVERED` (one per recommended segment above threshold).

## 7. Policy & autonomy
L1: produces reports only. Auto-starting prospecting runs from a recommendation requires L3 or operator confirmation.

## 8. Model & limits
Tier `deep` for synthesis (opt-in; `standard` default for `scan`), sub-research `fast`. Strict per-report budget.

## 9. Evaluation & metrics
Segment recommendations judged against later conversion (Growth Analyst), evidence coverage, operator adoption rate.
