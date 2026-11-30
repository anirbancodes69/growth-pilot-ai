# GrowthPilot AI — Current Development State

**Last updated:** 2026-11-30 · **Current phase:** Phase 1 (Core Platform) — in progress (21 of 24 tasks completed)

## Where we are

Phase 0 and GP-1.01 to GP-1.16 are merged into `develop` (PRs #1, #3, #5 and #6). GP-1.17 to
GP-1.21 are implemented on `feature/GP-1.17-1.21-platform-operations` (PR #9 into `develop`), awaiting
review. **The control
plane is functionally complete apart from its screens**; only the internal diagnostic agent exists.

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Business agent specs (8) | DOCUMENTED — no business agent implemented |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-30 |
| `api` | Health; accounts; tenants and roles; agent registry and settings; workflow runs and tasks; approvals; usage; monitoring |
| `agent-runtime` | Executes tasks: checkpoints, retries, recovery, policy-checked tools, budgets; routes events |
| `scheduler` | One leader: event relay, lease reaper, reconcilers, approval expiry, schedules (no API creates them), alerts, retention |
| `web` | Shell page showing API status; **no screens** (GP-1.22) |
| Model | Simulated by default. The Claude API provider is implemented and tested against a stub; **it has never called the real API** |
| Spending limits | Enforced per execution and run; agent-daily and tenant-monthly budgets are **unset by default** |
| Tracing | Optional (`make observability`); hand-written spans only |
| Database | Identity and execution tables with forced row-level security; **no business (CRM) tables** (Phase 2) |
| Tests | From a fresh clone of `f87da7c`, 2026-11-30: `make test` (887) four times and `make test-e2e` (5) passed |
| CI | Green on PR #6; for this branch, see the checks on PR #9 |
| Production images | Build and run locally; nothing deployed |

## Next task

**GP-1.22 — Operator web UI** (READY), then **GP-1.23 — Phase 1 end to end**. **GP-1.24 —
production hardening** is READY and closes the open security findings assigned to it.

## Known gaps to close

OD-002 and OD-005 are needed before Phase 2 live runs ([DECISIONS.md](DECISIONS.md)). Open security
findings are listed in [SECURITY.md](SECURITY.md) §15.

## Branch state

- `develop` (`817240d`) contains Phase 0 and GP-1.01–1.16.
- `feature/GP-1.17-1.21-platform-operations`: pushed; PR #9 open.
