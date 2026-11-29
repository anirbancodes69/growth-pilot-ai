# GrowthPilot AI — Current Development State

**Last updated:** 2026-11-29 · **Current phase:** Phase 1 (Core Platform) — in progress (16 of 24 tasks completed)

## Where we are

Phase 0 and GP-1.01 to GP-1.11 are merged into `develop` (PRs #1, #3 and #5). GP-1.12 to GP-1.16 are
implemented on `feature/GP-1.12-1.16-agent-control-plane` (PR #6 into `develop`), awaiting review. **An agent can now be run
end to end**: only the internal diagnostic agent exists.

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Business agent specs (8) | DOCUMENTED — no business agent implemented |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-29 |
| `api` | Health; accounts and sessions; tenants and roles; agent registry and settings; workflow runs and tasks |
| `agent-runtime` | Executes tasks: checkpoints, retries, recovery, cancellation; policy-checked tools |
| `scheduler` | Boot, health and shutdown only; **no scheduling, reaping or reconciliation** (GP-1.18) |
| `web` | Shell page showing API status; **no screens** (GP-1.22) |
| Model | Simulated by default. The Claude API provider is implemented and tested against a stub; **it has never called the real API** |
| Events | Contracts and tables only; **nothing publishes or consumes events** (GP-1.17) |
| Approvals | Created and honoured; **no way to approve or reject through the API** (GP-1.19) |
| Spending limits | **Not enforced** (GP-1.20) |
| Database | Identity and execution tables with forced row-level security; **no business (CRM) tables** (Phase 2) |
| Tests | `make test` (694) and `make test-e2e` (5) pass from a fresh clone of `21d08e7`, 2026-11-29 |
| CI | Green on PR #5; for this branch, see the checks on PR #6 |
| Production images | Build and run locally; nothing deployed |

## Next task

**GP-1.17 — Outbox relay and event router** (READY; starts with an ADR on cross-tenant reads under
forced RLS). Then GP-1.18 (scheduler), GP-1.19 (approvals), GP-1.20 (budgets), GP-1.21 (observability).

## Known gaps to close

A queue job lost from Redis is not recreated until GP-1.18. OD-002 and OD-005 are needed before
Phase 2 live runs ([DECISIONS.md](DECISIONS.md)). Open security findings SR-13 to SR-18 are listed
in [SECURITY.md](SECURITY.md) §15; SR-13 (no rate or spending limit) matters before real model use.

## Branch state

- `develop` (`e78ad12`) contains Phase 0 and GP-1.01–1.11.
- `feature/GP-1.12-1.16-agent-control-plane`: pushed; PR #6 open.
