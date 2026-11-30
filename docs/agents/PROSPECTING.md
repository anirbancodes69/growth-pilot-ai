# Production Agent: Prospecting (`prospecting`)

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Status:** DOCUMENTED · **Phase:** 2, after the MVP (DI-D)

Common model: [../AGENT_ARCHITECTURE.md](../AGENT_ARCHITECTURE.md). Integrations: [../INTEGRATIONS.md](../INTEGRATIONS.md).

## 1. Objective
Discover businesses that match a tenant's targeting criteria and create deduplicated, evidence-backed
company, contact and lead (stage `PROSPECT`) records.

## 2. Triggers
- Root task of a `prospecting_run` workflow run created by an operator (Phase 2).
- Scheduled runs (Phase 5); `MARKET_OPPORTUNITY_DISCOVERED` follow-ups (Phase 5, policy-gated).

## 3. Input (Zod sketch)
```ts
{ criteria: {
    industries: string[];                 // e.g. ['dental clinic']
    geography: { countryCode: 'IN'|'US'|'GB'|'AU'|EUCountry; region?: string; city?: string; radiusKm?: number };
    sizeSignals?: { minReviews?: number; hasWebsite?: boolean };
    exclude?: { domains?: string[]; companyIds?: string[] } };
  maxProspects: number;                   // 1..100
  audit: boolean;                         // chain Website Audit
  qualifyWithoutAudit: boolean }
```

## 4. Output
```ts
{ discovered: Array<{ companyId: string; leadId: string; isNew: boolean; website?: string; evidenceIds: string[] }>;
  skipped: Array<{ reason: 'DUPLICATE'|'EXCLUDED'|'OUT_OF_CRITERIA'|'INSUFFICIENT_DATA'; ref: string }>;
  searchSummary: { queries: number; sourcesUsed: string[] } }
```

## 5. Tools
| Tool | Action class | Notes |
|---|---|---|
| `search.businesses` | EXTERNAL_READ | BusinessSearchPort (provider per OD-002) |
| `search.web` | EXTERNAL_READ | WebSearchPort; locate official website when missing |
| `registry.lookup` | EXTERNAL_READ | Company registries where available (e.g. UK) |
| `web.fetch_page` | EXTERNAL_READ | Via web-inspector; contact/about pages only, robots.txt respected |
| `crm.find_company` / `crm.upsert_company` | INTERNAL_READ / INTERNAL_WRITE | Dedup by normalised registrable domain, then name+locality fuzzy match |
| `crm.upsert_contact` | INTERNAL_WRITE | Generic business mailboxes preferred; personal data only from public business pages with provenance |
| `evidence.record` | INTERNAL_WRITE | Required for every fact written |

## 6. Events
Emits `PROSPECT_DISCOVERED` per new or re-activated lead. Consumes none directly.

## 7. Rules
- Facts without evidence are not written. Decision-makers recorded only when a public source
  explicitly states the role (`confidence` stored); never inferred from guesswork.
- No LinkedIn scraping; respect provider terms (store only what terms allow) and robots.txt.
- Stops at `maxProspects`, budget, or `limits.maxToolCalls`.

## 8. Model & limits
Tier `standard`, effort `medium`; `maxTurns 30`, `maxToolCalls 60`, timeout 15 min, cost cap per
execution (COST_MODEL §5). Page extraction sub-steps may use `fast`.

## 9. Failure modes
Provider quota (retryable, backoff); zero results (SUCCEEDED with empty list + reason); ambiguous
duplicates (write as new with `possible_duplicate_of` flag for review).

## 10. Evaluation & metrics
Eval: criteria precision on labelled fixture result sets, dedup correctness, evidence coverage = 100%.
Metrics: prospects per run, duplicate rate, cost per prospect, operator rejection rate of prospects.
