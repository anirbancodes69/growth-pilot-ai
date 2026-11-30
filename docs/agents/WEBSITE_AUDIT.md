# Production Agent: Website Audit (`website_audit`)

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Status:** DOCUMENTED · **Phase:** 2, after the MVP (DI-D)

Common model: [../AGENT_ARCHITECTURE.md](../AGENT_ARCHITECTURE.md). Security: [../SECURITY.md](../SECURITY.md) §7–8, [ADR-0015](../decisions/0015-isolated-web-inspector.md).

## 1. Objective
Identify concrete, evidence-backed digital improvement opportunities on a prospect's website that
map to the tenant's services (e.g. slow mobile performance → performance optimisation; no online
booking → custom web app; outdated stack → rebuild).

## 2. Triggers
`PROSPECT_DISCOVERED` (company has website, run `audit=true`) via subscription; operator request
(`WEBSITE_AUDIT_REQUESTED`).

## 3. Input
```ts
{ companyId: string; url: string; auditProfile: 'standard' | 'quick'; maxPages: number /* ≤ 8 */ }
```

## 4. Output
```ts
{ overallScore: number /* 0–100, higher = healthier site */;
  findings: Array<{
    category: 'PERFORMANCE'|'TECHNICAL'|'UX'|'CONVERSION'|'MISSING_FUNCTIONALITY'|'SECURITY_HYGIENE'|'ACCESSIBILITY'|'SEO_BASICS';
    severity: 'CRITICAL'|'MAJOR'|'MINOR';
    title: string;               // ≤ 120 chars
    observation: string;         // what was observed, factual
    recommendation: string;      // what to do
    relatedService?: string;     // tenant service key
    evidenceIds: string[] }>;    // min 1 per finding
  metrics: { performanceScore?: number; lcpMs?: number; cls?: number; mobileFriendly?: boolean; https: boolean; techSignals: string[] };
  pagesInspected: string[] }
```

## 5. Tools
| Tool | Action class | Notes |
|---|---|---|
| `inspector.render_page` | EXTERNAL_READ | web-inspector: sanitised text, DOM signals (forms, CTAs, booking widgets, meta), screenshot ref |
| `inspector.discover_pages` | EXTERNAL_READ | Same-site links (contact, services, pricing, booking), robots.txt respected |
| `metrics.page_performance` | EXTERNAL_READ | PSI API or self-hosted Lighthouse (OD-009) |
| `evidence.record` | INTERNAL_WRITE | Metrics and excerpts become evidence items |
| `crm.save_audit` | INTERNAL_WRITE | Persists audit; lead stage → `AUDITED` |

No communication tools. Page content arrives as untrusted data blocks.

## 6. Events
Emits `WEBSITE_AUDIT_COMPLETED`. Consumes `PROSPECT_DISCOVERED`/`WEBSITE_AUDIT_REQUESTED` via subscriptions.

## 7. Rules
- Every finding cites evidence; metrics come from tools, never estimated by the model.
- Deterministic checks first (HTTPS, mobile viewport, missing forms/booking, broken links, metrics),
  model synthesis second (prioritisation, wording, service mapping).
- No intrusive testing: no form submission, no login attempts, no vulnerability scanning; GET only.
- Prompt-injection flagged pages: findings still produced, but evidence marked; downstream external actions require approval.

## 8. Model & limits
Page summarisation `fast`; synthesis `standard` effort `medium`. `maxPages 8`, timeout 10 min,
per-execution cost cap (COST_MODEL §5).

## 9. Failure modes
Site unreachable/timeouts (retry twice, then SUCCEEDED with `UNREACHABLE` finding as evidence);
bot protection (record, don't evade); non-HTML sites.

## 10. Evaluation & metrics
Fixture sites with known issues (recall/precision of findings), zero unevidenced findings, injection
corpus pages. Metrics: audit duration, cost per audit, findings per audit, operator usefulness rating.
