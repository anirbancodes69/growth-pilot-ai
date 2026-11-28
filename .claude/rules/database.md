---
paths:
  - "packages/db/**"
  - "**/migrations/**"
---

# Database rules

Authoritative: `docs/DATABASE_DESIGN.md`, ADR-0004, ADR-0007, ADR-0011.

- Every tenant-owned table: `tenant_id uuid NOT NULL`, `UNIQUE (tenant_id, id)`, composite FKs to tenant-owned parents, RLS `ENABLE` + `FORCE` + `tenant_isolation` policy (USING and WITH CHECK). No exceptions without an ADR.
- All tenant-scoped access goes through `withTenant(db, tenantId, work)` from `@growthpilot/db`. Never use session-level `SET`.
- After `CREATE TABLE` for a tenant table add `--> statement-breakpoint` and `CALL app.apply_tenant_isolation('public.<table>');`.
- Generate migrations with `make db-generate NAME=…`; hand-written SQL via `drizzle-kit generate --custom`.
- App role `growthpilot_app` has DML only and no `BYPASSRLS`; migrations run as `growthpilot_owner`.
- IDs UUIDv7 from the app; `timestamptz` UTC; money as `*_micros bigint` + `currency`; enums as `text` + `CHECK`, mirrored in Zod.
- Index every FK used in lookups; add partial indexes for queue-like queries (`status`, `next_attempt_at`, `lease_expires_at`).
- Migrations are reviewed SQL, forward-only, backward compatible with the previous app version (expand → migrate → contract). Never edit an applied migration.
- No transaction may span an LLM call or external HTTP call.
- Each migration PR: RLS policy, tenant-isolation test coverage (automatic via catalog enumeration — verify it picked the table up), docs/DATABASE_DESIGN.md updated.
