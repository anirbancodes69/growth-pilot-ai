# GrowthPilot AI — Integrations Architecture

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Status:** DOCUMENTED · **Authoritative for:** integration registry, adapter model, credential handling, provider candidates

Related: [SECURITY.md](SECURITY.md) · [AUTONOMY_POLICY.md](AUTONOMY_POLICY.md) · [COST_MODEL.md](COST_MODEL.md) · [ADR-0015](decisions/0015-isolated-web-inspector.md)

> **No provider access is assumed.** Every statement about third-party APIs below is a
> *candidate to verify*. Before implementing any adapter, the implementing task must confirm, from
> the provider's official documentation and terms, as of that date: API availability, required
> scopes/approval, rate limits, pricing, and whether storing results and multi-tenant/commercial use are permitted.
> Record the result in the task and in this document.

## 1. Architecture

```
Agent ─tool call─▶ Tool Gateway ─▶ Policy Engine (allow / deny / approval)
                        │
                        ▼
               Capability port (interface)        e.g. BusinessSearchPort, MailSendPort
                        │
              Provider adapter (replaceable)       e.g. BraveSearchAdapter, FakeSearchAdapter
                        │
       Credential resolver (server-side only) ──▶ integration_credentials / env secrets
                        │
       Outbound HTTP client (allow-listed hosts, timeouts, retries, metering → usage_records)
```

- **Ports, not vendors.** Agents and tools depend on capability ports in `packages/integrations`;
  adapters implement them. Swapping a provider is a configuration change plus an adapter.
- **Integration registry:** code-level catalogue of adapters (`key`, port, auth type, scopes,
  action classes, rate limits, cost unit, terms notes, `verifiedAt`) + per-tenant `integrations` rows.
- **Fake adapters** exist for every port and are the default in tests and local development.
- **Metering:** every adapter call writes a `usage_records` row (unit, quantity, price source).
- **Credentials:** platform-level keys (e.g. Claude, search) from environment/secret store; tenant
  OAuth tokens envelope-encrypted in `integration_credentials`. Tokens are never placed in prompts,
  tool inputs/outputs, logs or events.

## 2. Ports and candidate providers

| Port | Purpose | Candidates (to verify) | Notes & known constraints (unverified unless stated) | Phase |
|---|---|---|---|---|
| `LlmProvider` | Model calls | **Anthropic Claude API** (verified via Anthropic reference, 2026-11-03) | Messages API with client tools, structured outputs, prompt caching, batches | 1 |
| `BusinessSearchPort` | Find businesses by category + location | Google Places API (New); OpenStreetMap (Overpass); Foursquare Places; Yelp Fusion | **Google Places terms historically restrict caching/storing Places content** — may forbid building CRM records from it; verify. OSM data is ODbL (attribution/share-alike) and public Overpass/Nominatim instances have strict usage policies — self-hosting or a commercial OSM provider may be needed | 2 (OD-002) |
| `WebSearchPort` | General web search for research | Brave Search API; Tavily; Exa; SerpAPI-type providers; Claude server-side `web_search` tool | Bing Search APIs were reported retired (2025) and Google Custom Search JSON API reported closed to new customers — verify before considering either. Claude's server web search keeps results inside the model call (simple; cost per search + tokens) but is less controllable for evidence capture | 2 (OD-002) |
| `CompanyRegistryPort` | Official company data | UK Companies House API; other national registries | Companies House API is free with a key (verify limits). Useful for UK verification signals | 2–3 |
| `WebInspectionPort` | Fetch/render prospect sites, collect metrics | Self-hosted `web-inspector` (Playwright + Lighthouse) and/or Google PageSpeed Insights API | PSI API gives Lighthouse lab + CrUX field data without running Chrome ourselves (quota-limited; verify). See OD-009 | 2 |
| `MailSendPort` | Send outreach | Gmail API (operator's own mailbox); transactional/outreach providers (Amazon SES, Postmark, etc.) | Cold outreach from transactional providers may violate their AUP — verify. Gmail sending scopes for a public multi-tenant app require Google OAuth verification (and restricted scopes a security assessment) — fine for single-tenant internal use, costly for SaaS. Sending-domain strategy (separate domain, SPF/DKIM/DMARC, warm-up) is part of OD-003 | 3 |
| `MailboxReadPort` | Ingest replies | Gmail API (watch + history), IMAP | `gmail.readonly`/`gmail.modify` are restricted scopes — same verification concern | 3 |
| `CalendarPort` | Propose/book meetings | Google Calendar API; Cal.com | Calendar writes are approval-gated | 3 |
| `CrmSyncPort` | Sync to external CRMs | HubSpot, Pipedrive APIs | Optional; GrowthPilot is the system of record for agents | 6 |
| `CodeHostPort` | Portfolio evidence for proposals | GitHub REST API | Read-only, tenant-authorised | 4 |
| `PaymentsPort` | Billing (SaaS) | Stripe | FINANCIAL action class — always approval for agent-initiated actions; platform billing is not agent-driven | 6 |
| `EmbeddingPort` | Vectors for semantic memory | Voyage AI or another embeddings provider | Anthropic offers no embeddings endpoint; OD-012 | 5 |

### LinkedIn

GrowthPilot will **not** scrape LinkedIn or automate LinkedIn accounts; LinkedIn's terms prohibit
it and accounts get restricted. Official LinkedIn APIs are limited to approved partner programmes
and do not provide general prospect search. Until a permitted access path is verified, LinkedIn is
supported only as: operator-entered profile URLs on contacts, and outreach *suggestions* the operator
performs manually.

## 3. Outbound HTTP & SSRF controls

All outbound HTTP from integrations uses one client (`packages/integrations/http`):

- **Platform adapters:** host allow-list per adapter (e.g. `api.anthropic.com`), TLS required.
- **Arbitrary prospect URLs** (websites to audit) are **never fetched from `agent-runtime`**. They go
  to the isolated `web-inspector` service ([ADR-0015](decisions/0015-isolated-web-inspector.md)),
  which enforces: http/https only; ports 80/443; DNS resolution then IP check against private,
  loopback, link-local, CGNAT, multicast and cloud metadata ranges (IPv4 and IPv6) — and pins the
  connection to the checked IP (prevents DNS rebinding); re-check on every redirect (max 5);
  response size cap (e.g. 5 MB), time cap, content-type allow-list; no cookies/credentials; and it
  has no network route to PostgreSQL, Redis or internal services.
- Timeouts, retries with jitter, per-provider circuit breaker, per-tenant + global rate limits.

## 4. Rate limiting & quotas

Each adapter declares provider limits; a Redis token bucket enforces a configured fraction of them
globally, and tenant quotas subdivide that. Exceeding a quota returns a retryable `RATE_LIMITED`
tool error with `retryAfter`, so agents back off instead of failing.

## 5. Adding an integration (checklist)

1. Verify official API, terms, scopes, limits, pricing; record with date (`verifiedAt`).
2. Define/extend the capability port and Zod schemas in `packages/contracts`.
3. Implement adapter + fake adapter + recorded-response tests (no live calls in CI).
4. Assign action classes to each operation; update policy rules and [AUTONOMY_POLICY.md](AUTONOMY_POLICY.md).
5. Add metering (`usage_records`) and cost assumptions to [COST_MODEL.md](COST_MODEL.md).
6. Security review (`/security-review-checklist` skill, plus the built-in `/security-review`): credentials, SSRF, data stored, PII.
