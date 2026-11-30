# GrowthPilot AI — Orchestration & Coordination

**Doc version:** 0.3.0 · **Last reviewed:** 2026-12-01 · **Status:** task dispatch, agent runtime, scheduler, event routing and task requests IMPLEMENTED (GP-1.14–1.18) · **Authoritative for:** task dispatch, event routing, collaboration rules, idempotency, loop prevention, budgets, Temporal evaluation

Related: [AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md) · [EVENT_CONTRACTS.md](EVENT_CONTRACTS.md) · [AUTONOMY_POLICY.md](AUTONOMY_POLICY.md) · [ADR-0005](decisions/0005-bullmq-for-mvp-temporal-deferred.md) · [ADR-0006](decisions/0006-transactional-outbox.md)

## 1. Model: hybrid orchestration

- **Central control plane** owns registration, task creation, scheduling, policy, budgets,
  approvals, workflow state and recovery.
- **Event-driven choreography** connects agents: an agent publishes a domain event; declared
  **subscriptions** turn events into downstream tasks — but only through the control plane, which
  applies policy, dedupe, depth and budget checks.
- Agents never call each other directly and never enqueue jobs themselves.

```mermaid
sequenceDiagram
  participant Op as Operator
  participant API as api (Task Service)
  participant PG as PostgreSQL
  participant SCH as scheduler (outbox relay)
  participant Q as Redis/BullMQ
  participant RT as agent-runtime
  Op->>API: POST /workflow-runs (prospecting criteria, budget)
  API->>PG: tx: workflow_run + task(prospecting) + outbox(TASK_DISPATCH)
  SCH->>PG: poll unpublished outbox rows
  SCH->>Q: add job agent.prospecting {taskId} (jobId = taskId:attempt)
  RT->>Q: take job
  RT->>PG: CAS claim → RUNNING; execute; tx: companies/leads + events(PROSPECT_DISCOVERED…)
  SCH->>Q: publish events to events queue
  RT->>PG: event router: subscription website_audit ← PROSPECT_DISCOVERED → TaskService.createTask (policy, dedupe, depth, budget)
```

## 2. Queues

| Queue | Producer | Consumer | Payload |
|---|---|---|---|
| `agent.<agent_key>` (one per agent) | Task Service after commit; agent-runtime for retries; scheduler reconciler (GP-1.18) | agent-runtime | `{ tenantId, taskId }` — identifiers only, never business data |
| `events` | Outbox relay | Event router (agent-runtime) | `{ eventId }` |
| `scheduler.tick` (repeatable) | scheduler | scheduler | cron evaluation |

Rules: job payloads carry IDs only (data is read from PostgreSQL under RLS); BullMQ `jobId` is
deterministic (`<taskId>.<attempt>`; BullMQ forbids `:`) so double-publishing is a no-op; `removeOnComplete` keeps Redis
small (history lives in PostgreSQL).

**Dispatch as built (GP-1.14, 1.16):** the Task Service commits the task, moves it `PENDING → QUEUED`
and then adds the job. `tenantId` travels with the job so the worker can set the tenant context; a
forged value finds no task under row-level security. If adding the job fails, the task stays `QUEUED`
until the scheduler's reconciler queues it again. The outbox relay publishes events; it does not
carry task dispatch.

**Runtime as built (`services/agent-runtime`, GP-1.16):** one BullMQ worker per agent queue
(`AGENT_QUEUES` selects them). Claiming locks the task row under a per-tenant, per-agent advisory
lock, so the tenant concurrency limit is exact; a task that cannot start yet goes back as a delayed
job. The lease (`TASK_LEASE_SECONDS`, default 60) uses the database clock and is renewed every third
of its length; every write is fenced by it. A killed worker is recovered when BullMQ redelivers the
stalled job and the lease has expired. On `SIGTERM` running tasks are handed back without using up an
attempt. A job lost from Redis, or never added, is
recreated by the scheduler (§11).

**Agents without a model (GP-2.20).** With the simulated provider the runtime serves only agents that
define a simulation. Tasks of the others are created and stay `QUEUED`, using no attempts, until a
runtime that can run them consumes the queue; monitoring reports them as waiting work. Configuring a
real model therefore processes the whole backlog, within the budgets.

## 3. Why BullMQ is sufficient for the MVP (Temporal evaluation)

| Requirement | How it is met without Temporal |
|---|---|
| Durable task state | PostgreSQL `tasks`/`agent_executions`/`execution_steps`; Redis is disposable |
| Resume after crash | Leases + reaper + step checkpoints |
| Retries with backoff | Task-level policy in Task Service (BullMQ delays for timing) |
| Long waits (approvals: days) | Task parked in `WAITING_APPROVAL` in PostgreSQL — no worker or timer held |
| Scheduled runs | `schedules` table + scheduler cron, leader-locked |
| Exactly-once side effects | Not provided by Temporal either; we use idempotency keys + CAS |

**Decision:** BullMQ + PostgreSQL state machine for Phases 1–4. **Re-evaluate Temporal** when any of:
multi-step workflows need compensation/sagas across external systems; we hand-write more than ~3
bespoke durable timers/state machines beyond tasks/approvals; workflow definitions need versioned
replay; or operational incidents trace to our own orchestration code. Temporal adds a cluster
(server + persistence) that a solo operator must run — not justified today.

## 4. Event routing & subscriptions

Subscriptions are declared in code (`packages/agents/src/subscriptions.ts`) and versioned with the
agents. Implemented: `DIAGNOSTIC_COMPLETED` → `system_diagnostic` and `REPLY_RECEIVED` → `engagement`. Others
are planned:

| Event | Subscriber agent | Condition | Phase |
|---|---|---|---|
| `PROSPECT_DISCOVERED` | `website_audit` | company has website AND run config `audit=true` | 2 |
| `WEBSITE_AUDIT_COMPLETED` | `lead_qualification` | — | 2 |
| `PROSPECT_DISCOVERED` (no website) | `lead_qualification` | run config `qualifyWithoutAudit=true` | 2 |
| `LEAD_QUALIFIED` | `outreach` | campaign attached to run AND lead meets campaign threshold | 3 |
| `REPLY_RECEIVED` | `engagement` | Starts a new chain for each message (implemented, GP-2.20) | 2 |
| `MEETING_REQUESTED` / interest signal | `proposal` | operator confirms opportunity | 4 |
| `DEAL_WON` / `DEAL_LOST` / `CAMPAIGN_ANALYSED` triggers | `growth_analyst` | scheduled + on deal close | 4 |

**Delivery as built (GP-1.17).** An agent declares what a success announces (`publishes`); the
events are recorded in the transaction that records the success. The scheduler's relay finds tenants
with unpublished events (system role), then publishes each tenant's batch to the `events` queue and
marks it, so delivery is at least once. The router in `agent-runtime` handles each subscription in its
own transaction:

1. lock `(event, consumer)`; skip if already processed or given up;
2. apply the subscription's mapping; check that the event is one it answers (below); apply the
   guards in §5–6;
3. create the task with `dedupe_key = <consumer>:<entity_id>:v<event schema major>` and record the
   consumption, together; dispatch after commit.

A temporary failure is retried with exponential backoff, up to 10 deliveries; a failure that cannot
succeed is recorded as `FAILED` at once. One subscription failing does not hold back the others. When
every subscription is settled the router marks the event (`consumer = 'router'`). A follow-up
that arrives after its workflow run finished reopens the run; a cancelled run stays closed.

**Which events a subscription answers** ([ADR-0022](decisions/0022-platform-seams-for-business-agents.md), GP-2.16):

| `chain` | Answers | Creates | Guards |
|---|---|---|---|
| `continue` (default) | Events a task caused (`causationId` set), whoever produced them | A follow-up of that task | §6 |
| `start` | Events no task caused, from a person, an integration or the platform | A root task, `created_by_kind = system` | Enabled agent and dedupe key; import limits and budgets bound the volume. A disabled agent is recorded as a policy refusal |

An agent's own events always carry the causing task, and the database lets a worker publish only such
events, so an agent cannot start a chain. Keyed by message, each inbound message gets its own chain,
and repeating a delivery creates nothing.

## 5. Controlled collaboration

Agents may request work from an agent via the `tasks.request` tool. The Tool Gateway gathers the
facts and the policy engine decides; the call is allowed only if **all** hold:

1. Target is in the requesting agent's `mayRequest` list.
2. Target agent is enabled for the tenant.
3. Policy engine allows the requested action class at the current autonomy level.
4. Workflow run budget has headroom (cost reservation succeeds).
5. Causation depth ≤ `MAX_DEPTH` (default 6) and run task count ≤ `MAX_TASKS_PER_RUN` (default 500, tenant-configurable lower).
6. `dedupe_key` is new for the tenant (unique constraint `tasks(tenant_id, dedupe_key)`).

## 6. Loop prevention

| Mechanism | Detail |
|---|---|
| Causation chain | Each task stores `parent_task_id`, `root_task_id`, `depth`; events carry `correlation_id` + `causation_id` |
| Depth limit | Creation rejected when `depth > MAX_DEPTH` |
| Per-run caps | Max tasks and max cost per workflow run; a wall-clock limit per run is not built |
| Chain cap | A chain outside any workflow run holds at most 100 tasks |
| Dedupe keys | Same subscription on same entity cannot create a second task |
| Cycle check | Creation rejected if the same agent and primary entity already appear in the task's ancestor chain (`tasks.primary_entity_type/id`) |
| Rate limits | Global and per-tenant concurrency per agent (built). A task-creation rate limit is not built (GP-1.24) |

Violations are recorded as policy decisions (`DENY`, reason `LOOP_GUARD`) and surface on the dashboard.

## 7. Concurrency

- Per-agent BullMQ worker concurrency (`concurrency.global`) per replica.
- Per-tenant concurrency enforced at claim time (count of RUNNING tasks for tenant+agent; if at
  limit, job is delayed briefly — not failed).
- Entity-level mutual exclusion for writes that must not interleave (e.g. two audits for the same
  company) via `pg_advisory_xact_lock(hash(tenant, entity))` inside the commit transaction.

## 8. Idempotency summary

| Boundary | Key |
|---|---|
| API POST that creates resources | `Idempotency-Key` header stored per tenant for 24 h |
| Task creation | `tasks(tenant_id, dedupe_key)` unique |
| Job dispatch | BullMQ `jobId = taskId.attempt` |
| Task claim | CAS on status |
| Event consumption | `event_consumptions(tenant_id, event_id, consumer)` unique |
| External side effects | `tool_calls(tenant_id, idempotency_key)` unique; the key is passed to the provider where supported |

## 9. Dead-letter handling

Dead-lettered tasks stay in PostgreSQL with the last error, all attempts and steps. They appear in
the dashboard's dead-letter view; operators can inspect, fix config, and **retry** or **discard**
(discard = `CANCELLED` with reason). Repeated dead letters raise an alert; an agent whose executions
mostly fail is paused for the tenant ([OBSERVABILITY.md](OBSERVABILITY.md) §5). The dashboard view
arrives with GP-1.22. See [runbooks/stuck-or-dead-lettered-tasks.md](runbooks/stuck-or-dead-lettered-tasks.md).

## 10. Budgets (execution side)

Before each model call the runtime **reserves** the worst-case cost against the execution, workflow
run, agent-day and tenant-month budgets; after the call it **commits** the actual cost from `usage`.
If a reservation does not fit, no call is made and the task is `CANCELLED`
(`BudgetExhaustedError`). Follow-up tasks are not created in a run that has spent its budget. See
[COST_MODEL.md](COST_MODEL.md) §5.

## 11. Scheduler responsibilities

Single active instance: every replica runs the same jobs, but only the one holding a PostgreSQL
advisory lock on a dedicated connection does the work; the others stand by and take over when that
connection ends. Each pass finds due work with the system role, then acts per tenant with the worker
role ([ADR-0020](decisions/0020-system-role-for-cross-tenant-discovery.md)). Every action re-checks
under a lock, so two leaders briefly overlapping do no harm.

| Job | Every | What it does |
|---|---|---|
| Outbox relay | 0.5 s (`OUTBOX_POLL_MS`) | Publishes unpublished events, per tenant, `FOR UPDATE SKIP LOCKED` |
| Lease reaper | 5 s | `RUNNING` tasks whose lease expired more than `RECONCILE_AFTER_SECONDS` ago: execution `ABANDONED`; task queued again, dead-lettered or cancelled |
| Task reconciler | 10 s | `PENDING`/`QUEUED` tasks not handed over for `RECONCILE_AFTER_SECONDS` (default 60), and overdue retries, are queued again. Adding an existing job changes nothing |
| Event reconciler | 10 s | Published events without a `router` mark are published again (events up to 7 days old) |
| Approval expiry | 30 s | Overdue approvals become `EXPIRED`; their tasks are cancelled |
| Schedules | 5 s | Due schedules create a task or workflow run and move on in one transaction; missed firings collapse into one. An invalid schedule is disabled; a refused one (disabled agent) skips that firing. No API creates schedules yet (Phase 5) |
| Alerts | 1 min | Pauses agents whose executions mostly fail; warns about unpublished events |
| Retention | 1 h | Expired idempotency keys, sessions dead for 7 days, and execution steps of succeeded or cancelled tasks older than `EXECUTION_STEP_RETENTION_DAYS` (default 90, minimum 30) |

Redis holds nothing that cannot be rebuilt: after it is wiped, waiting tasks and unrouted events are
sent again within about `RECONCILE_AFTER_SECONDS`.
