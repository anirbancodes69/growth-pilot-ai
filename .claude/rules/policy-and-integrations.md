---
paths:
  - "packages/policy/**"
  - "packages/integrations/**"
  - "services/web-inspector/**"
---

# Policy engine & integration rules

Authoritative: `docs/AUTONOMY_POLICY.md`, `docs/SECURITY.md`, `docs/INTEGRATIONS.md`, ADR-0008, ADR-0015.

## Policy engine
- Pure and deterministic: no I/O, no clock reads (time passed in), no randomness. Default **DENY**.
- Hard rules (FINANCIAL, CONTRACTUAL, IRREVERSIBLE, pricing exceptions, sensitive) can never return ALLOW at any autonomy level. Suppression/do-not-contact always DENY.
- Effective autonomy = most restrictive across tenant, agent, workflow/campaign, tool, action scopes.
- Every rule change: table-driven tests for allow/deny, property tests stay green, `POLICY_VERSION` bumped, docs updated.

## Integrations
- Verify the provider's official API, terms (storage/commercial use), scopes, limits and pricing **before** implementing; record `verifiedAt` in the adapter registry and INTEGRATIONS.md. Never assume access.
- Agents depend on capability ports; adapters are replaceable; every port has a fake adapter used in tests.
- Credentials resolved server-side only; never returned in tool results, logged, or placed in prompts/events.
- Every billable call writes a `usage_records` row with price provenance.
- Allow-listed hosts, TLS, timeouts, retries with jitter, circuit breaker, rate limits.

## web-inspector
- http/https on 80/443 only; resolve → validate IP (block private, loopback, link-local, CGNAT, multicast, metadata; IPv4+IPv6) → pin connection; re-validate on each redirect (max 5); size/time/content-type caps; no cookies/credentials; GET only; robots.txt respected.
- Return sanitised text, structured metrics and size-capped screenshots only.
