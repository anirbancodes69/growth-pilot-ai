# ADR-0011: Drizzle ORM with reviewed SQL migrations

- **Status:** Accepted (reversible until GP-1.06 starts)
- **Date:** 2026-11-28

## Context
We need typed queries, SQL-first migrations, first-class support for RLS policies, partial indexes,
composite FKs, `SET LOCAL` per transaction and pgvector.

## Decision
Drizzle ORM for schema definition and typed queries; drizzle-kit to generate SQL migrations that are
reviewed and committed; hand-written SQL migrations for roles, RLS policies, functions. Raw SQL via
Drizzle's `sql` template is acceptable for complex queries.

## Alternatives considered
| Option | Trade-off |
|---|---|
| Prisma | Excellent DX, but RLS/`SET LOCAL` per transaction and advanced Postgres features need workarounds; heavier engine |
| TypeORM | Weaker typing, decorator-heavy entities, migration quality issues |
| Kysely + plain SQL migrations | Very good fit too; Drizzle chosen for schema-as-code + migration generation. Kysely is the fallback |

## Consequences
+ Typed SQL close to the metal; migrations are plain SQL.
− Drizzle-kit generation must be reviewed carefully (no automatic destructive changes in prod).
