# GrowthPilot AI — Current Development State

**Last updated:** 2026-11-29 · **Current phase:** Phase 1 (Core Platform) — in progress

## Where we are

Phase 0 (Foundation) is complete and published. **GP-1.01 — Monorepo scaffold and containerised
toolchain** is complete on `feature/GP-1.01-monorepo-scaffold` (awaiting review/merge into `develop`).

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Agent specs (8) | DOCUMENTED — no agent implemented |
| Docker dev infra (PostgreSQL 17 + pgvector 0.8.1, Redis 7.4.6, Mailpit 1.27) | IMPLEMENTED + VERIFIED 2026-11-28 |
| Docker test infra (tmpfs, isolated) | IMPLEMENTED + VERIFIED 2026-11-28 |
| Monorepo (pnpm 12 + Turborepo, TS 6.0 strict, ESLint 10 + Prettier) | IMPLEMENTED + VERIFIED 2026-11-29 (GP-1.01) |
| Toolbox container (Node 26.13.1) | IMPLEMENTED + VERIFIED: `make lint`, `make typecheck`, `make test-unit` pass with no host Node |
| `@growthpilot/shared` | UUIDv7 generator with 14 passing unit tests |
| Makefile | Infra + toolchain targets work; `migrate`, `seed`, `test` exit 2 with the implementing task ID |
| Application services (web, api, agent-runtime, scheduler) | DOCUMENTED only |
| Production Compose / deployment | DOCUMENTED only; nothing deployed |
| Tests | Unit tests only (`make test-unit`); integration/CI arrive in GP-1.05 |
| CI | None yet (GP-1.05) |

## Decisions

- **OD-001 resolved 2026-11-28:** first-party server-side session authentication ([ADR-0016](decisions/0016-first-party-session-authentication.md)). GP-1.08 is no longer blocked.
- Remaining open decisions are needed later: OD-002 and OD-005 before Phase 2 live runs; see [DECISIONS.md](DECISIONS.md).

## Next task

Merge GP-1.01, then **GP-1.04 (config & shared foundations)** — recommended next because GP-1.05 (tests/CI) depends on it. GP-1.02 and GP-1.03 are also READY ([TASKS.md](TASKS.md)).

## Branch state

- `main` and `develop` are pushed to `origin` (both at the Phase 0 foundation commit `e779b2c`).
- `feature/GP-1.01-monorepo-scaffold`: GP-1.01 complete, local, not yet pushed.
