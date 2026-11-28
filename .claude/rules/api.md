---
paths:
  - "apps/api/**"
---

# API rules (NestJS)

Authoritative: `docs/API_DESIGN.md`, `docs/SECURITY.md` §3–4.

- REST under `/api/v1`; plural kebab-case resources; camelCase JSON; cursor pagination; RFC 9457 problem+json errors with `code` and `traceId`.
- Validate every body/query/param with Zod schemas from `packages/contracts` (custom Zod pipe); reject unknown fields.
- Every route declares required permission metadata; the global guard fails closed when metadata is missing.
- Tenant context comes from the session + verified `X-Tenant-Id`; never from request bodies. Other tenants' resources return 404.
- State-changing routes: CSRF check; creation routes accept `Idempotency-Key` (required for tasks/workflow runs).
- Controllers are thin: delegate to module services; no direct table access across modules.
- Audit-log security-relevant actions (auth, roles, config, approvals, campaign authorisation, integrations, exports/deletions).
- Health endpoints `/health/live` and `/health/ready` stay unauthenticated and free of sensitive detail.
