# ADR-0007: Tenant isolation via tenant_id, composite foreign keys and PostgreSQL RLS

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Principle 12: tenant isolation is fundamental. GrowthPilot will become multi-tenant SaaS; customer
zero is tenant #1. Application-only filtering fails open on a single missed `WHERE`.

## Decision
Shared database, shared schema, `tenant_id` on every tenant-owned row, plus:
1. Composite FKs `(tenant_id, parent_id)` so rows cannot reference another tenant's rows.
2. RLS `ENABLE` + `FORCE` with `tenant_id = current_setting('app.tenant_id')::uuid` policies.
3. `SET LOCAL app.tenant_id` per transaction; app role without `BYPASSRLS`.
4. Automated cross-tenant test suite enumerating all tenant tables.
Details: [../DATABASE_DESIGN.md](../DATABASE_DESIGN.md) §2.

## Alternatives considered
- Schema-per-tenant: migration fan-out, connection/pool complexity; better isolation not needed yet.
- Database-per-tenant: strongest isolation, highest cost/ops; reserve for enterprise tier if demanded.

## Consequences
+ Isolation enforced even if application code has a bug.
− Every transaction must set tenant context (helper makes this the only path); cross-tenant system
  jobs need carefully scoped `SECURITY DEFINER` functions.
