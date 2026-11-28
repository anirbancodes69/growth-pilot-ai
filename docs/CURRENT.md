# GrowthPilot AI — Current Development State

**Last updated:** 2026-11-29 · **Current phase:** Phase 1 (Core Platform) — in progress (11 of 24 tasks completed)

## Where we are

Phase 0 and GP-1.01 to GP-1.06 are merged into `develop` (PRs #1 and #3). GP-1.07 to GP-1.11 are
implemented on `feature/GP-1.07-1.11-identity-and-control-schema`, awaiting review in [PR #5](https://github.com/anirbancodes69/growth-pilot-ai/pull/5).

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Agent specs (8) | DOCUMENTED — no agent implemented |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-29 |
| `api` | Health; register, sign in, sign out, session; create, read and update tenants; role-based access |
| `web` | Shell page showing API status; **no sign-in screens** (GP-1.22) |
| `agent-runtime`, `scheduler` | Boot, health and shutdown only; **no job processing** |
| Shared packages | `config`, `shared`, `platform`, `db`, `contracts`, `testing` |
| Database | Identity and execution tables with forced row-level security; **no business (CRM) tables** (Phase 2) |
| Contracts | Approval events and API DTOs, snapshotted; compatibility check in CI |
| Tests | `make test` and `make test-e2e` pass locally |
| CI | [ci.yml](../.github/workflows/ci.yml) [passed](https://github.com/anirbancodes69/growth-pilot-ai/actions/runs/46201919949) on PR #5, including the contract compatibility check |
| Production images | Build locally; nothing deployed |

## Next task

**GP-1.12 — Agent SDK** (READY), then GP-1.13 (registry), GP-1.14 (task service), GP-1.15 (policy
engine) and GP-1.16 (agent runtime worker).

## Blockers / pending owner decisions

None for Phase 1. To settle by ADR in GP-1.17: how the outbox relay reads across tenants under forced
RLS ([DATABASE_DESIGN.md](DATABASE_DESIGN.md) §2). OD-002 and OD-005 are needed before Phase 2 live runs.

## Branch state

- `develop` (`c103f2a`) contains Phase 0 and GP-1.01–1.06.
- `feature/GP-1.07-1.11-identity-and-control-schema`: pushed, PR #5 open into `develop`.
