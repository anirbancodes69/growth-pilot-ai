# Runbook: Stuck, failing or dead-lettered agent tasks

**Applies from:** Phase 1 (GP-1.16+) · **Last reviewed:** 2026-11-30 · Background: [../AGENT_LIFECYCLE.md](../AGENT_LIFECYCLE.md), [../ORCHESTRATION.md](../ORCHESTRATION.md)

> A task whose queue job is lost is queued again by the scheduler after about a minute
> (`RECONCILE_AFTER_SECONDS`). If it stays `QUEUED` longer, check that the scheduler is healthy and
> that one instance logs `this instance leads the scheduler`.

## 1. Triage

| Observation | Likely cause | Check |
|---|---|---|
| Many tasks `QUEUED`, none `RUNNING` | Workers down, agent paused, or Redis jobs missing | `make ps`; `GET /monitoring/agents` (`pausedAt`, alerts); `GET /monitoring/queues`; scheduler logs |
| Tasks `RUNNING` for longer than timeout | Worker died; reaper not running | `lease_expires_at` in the past? Is the scheduler leader alive? |
| Spike in `DEAD_LETTERED` for one agent | Provider outage, bad agent version, poison input | Last error on tasks; execution steps; provider status |
| Tasks `FAILED` with schema errors | Agent output contract mismatch after a change | Agent version; eval results for that version |
| Tasks stuck `WAITING_APPROVAL` | Approval backlog | Approvals inbox; expiry policy |

## 2. Actions

1. **Stop the bleeding:** pause the affected agent for the tenant (`PATCH /agents/{key}/config` with
   `paused: true`). Its tasks wait; `paused: false` resumes it, including after an automatic pause.
   (`enabled: false` instead cancels the tasks it would have claimed.)
2. **Workers/scheduler down:** `make logs SERVICE=agent-runtime` / `scheduler`; `make restart SERVICE=…`. Leases expire and tasks resume automatically.
3. **Redis lost/flushed:** no action required beyond ensuring the scheduler runs; the reconciler re-enqueues `QUEUED` tasks from PostgreSQL. Verify queue depth recovers.
4. **Bad agent version:** pin the previous version (`tenant_agent_configs.pinned_version`) and retry.
5. **Dead letters:** inspect each (`GET /tasks/{id}`, execution steps). If cause fixed → **Retry**; if invalid → **Discard** (CANCELLED with reason). Never delete task rows.
6. **Ambiguous side effect** (tool call `STARTED` without result): check provider for the idempotency key; record the real outcome manually before retrying.

## 3. After the incident

Record cause and fix in PROJECT_STATUS (risk/debt registers if relevant); add a regression test; consider alert threshold tuning.
