# GrowthPilot AI — Current Development State

**Last updated:** 2026-12-01 · **Current phase:** Phase 2 (Growth Pipeline, MVP) — in progress; GP-2.15 to GP-2.20 in review

## Where we are

Phase 1 is complete and merged into `develop`. On 2026-11-30 the owner accepted the growth pipeline
decisions D1–D8: the MVP is now that pipeline, evidence first
([ADR-0021](decisions/0021-evidence-first-growth-pipeline.md)). DI-0 and the first part of DI-1
(GP-2.15–2.19) are on `feature/GP-2.15-2.19-evidence-foundation` (PR #14 into `develop`, awaiting
review). Evidence extraction (GP-2.20) is on `feature/GP-2.20-engagement-extraction` (PR #16, stacked on PR #14,
awaiting review). **Prospects and conversations can be imported, opt-outs are recorded, and an agent
extracts quotes from replies — so far only with a scripted model. Nothing can send a message.**

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Business agent specs (8) | `engagement`: evidence extraction IMPLEMENTED (fake model only); the rest DOCUMENTED |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-30 |
| `api` | Health; accounts; tenants and roles; agent registry and settings; workflow runs, tasks and executions; approvals; usage; monitoring; **campaigns, prospects, conversations, messages and suppressions** |
| `agent-runtime` | Executes tasks: checkpoints, retries, recovery, policy-checked tools, budgets; routes events. Runs `engagement` for each imported reply **only when a model is configured**; otherwise those tasks wait, queued |
| `scheduler` | One leader: event relay, lease reaper, reconcilers, approval expiry, schedules (no API creates them), alerts, retention |
| `web` | Operator console for the platform. **No pipeline screens** (GP-2.21, DI-5), tenant settings, usage reports or members |
| Opt-out | Rules recognise English requests when a message is stored and suppress the sender. **The policy engine does not read the suppression list yet**: it still refuses every recipient |
| Model | Simulated by default. The Claude API provider is implemented and tested against a stub; **it has never called the real API** |
| Spending limits | Enforced per execution and run; agent-daily and tenant-monthly budgets are **unset by default** |
| Tracing | Optional (`make observability`); hand-written spans only |
| Database | Identity, execution and pipeline tables with forced row-level security. Evidence claims are written unverified; **no API or screen shows or reviews them** (GP-2.21). Pipeline records **cannot be deleted** (synthetic data only) |
| Production | Compose draft with TLS proxy, verified locally (`make prod-smoke`); **nothing deployed**; third-party images need updating first (SR-31) |
| Tests | GP-2.20 tree, local, 2026-12-01: `make test` (1264), `make lint`, `make typecheck`, `make contracts-check`, `make config`, `make compose-lint`, `make images`, `make test-e2e` (9), `make prod-smoke` and `make test-chaos` passed; `make up` upgraded the development database to migration `0021`. Not run for this tree: a fresh clone, `make scan-images`, `make secrets-scan` |
| CI | Passed on PR #14 (GP-2.15–2.19). For GP-2.20, see the checks on PR #16 |

## Next

1. Review and merge PR #14, then PR #16 (retargeted to `develop`).
2. **GP-2.21:** confirm or reject claims, and a screen showing them with their conversation.
3. **GP-2.22:** extraction and injection datasets and the DI-1 scenarios.

Open decisions that matter later: **OD-013** (retention, before any real data), **OD-005** (budget,
before real model calls), **OD-003**, **OD-007** and **OD-011** (before real mail), **OD-002** and
**OD-009** (before automated discovery) ([DECISIONS.md](DECISIONS.md)).

## Known gaps to close

- Before any real person's data: retention and erasure (SR-37, OD-013); read-only role access (SR-39).
- Before real sending: opt-out coverage (SR-38), the send-time suppression check (audit C8), legal review.
- Before any deployment: update the production `postgres` and `redis` images (SR-31, R-15).
- Before real model use: tenant budgets, a provider-side limit, SR-18, SR-29 and SR-43 (waiting replies are all processed at once).

Open security findings are listed in [SECURITY.md](SECURITY.md) §15.

## Branch state

- `develop` (`a4c1d10`) contains Phase 0, Phase 1 and the growth pipeline plan.
- `feature/GP-2.15-2.19-evidence-foundation`: pushed; PR #14 open.
- `feature/GP-2.20-engagement-extraction`: pushed; PR #16 open into the branch above.
