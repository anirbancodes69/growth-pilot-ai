# GrowthPilot AI — Agent Task & Execution Lifecycle

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Status:** task, execution and approval lifecycle IMPLEMENTED (GP-1.14–1.19); including the scheduler's reaper and expiry (GP-1.18) · **Authoritative for:** task, execution and approval state machines; retries; recovery; cancellation

Related: [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) · [ORCHESTRATION.md](ORCHESTRATION.md) · [DATABASE_DESIGN.md](DATABASE_DESIGN.md) · [runbooks/stuck-or-dead-lettered-tasks.md](runbooks/stuck-or-dead-lettered-tasks.md)

> **Terminology.** An *agent task* is runtime work for a production agent (statuses below, in
> `UPPER_SNAKE`). An *engineering task* is a backlog item in [TASKS.md](TASKS.md) with statuses
> `NOT_STARTED … COMPLETED`. The two status vocabularies are deliberately different.

## 1. Entities

| Entity | Meaning | Table |
|---|---|---|
| Workflow run | A correlated set of tasks pursuing one goal, sharing a correlation ID and budget | `workflow_runs` |
| Agent task | One unit of work assigned to one agent, with validated input | `tasks` |
| Agent execution | One **attempt** to perform a task (attempt 1..N) | `agent_executions` |
| Execution step | One model turn or tool call inside an execution (checkpoint) | `execution_steps`, `tool_calls` |
| Approval | A human decision a task is waiting on | `approvals` |

`agent_executions` fulfils the role of "task attempts"; there is no separate `task_attempts` table.

Workflow run statuses are derived from the run's tasks whenever one changes: `PENDING` until a task
is first attempted, `RUNNING` while any task is unfinished, then `FAILED` if any task failed or was
dead-lettered, `CANCELLED` if all were cancelled, otherwise `SUCCEEDED`. A follow-up task created by an event can
arrive after that and reopens the run. Cancelling a run is final.

## 2. Agent task state machine

```mermaid
stateDiagram-v2
  [*] --> PENDING: created (validated, policy-checked)
  PENDING --> QUEUED: enqueued (after commit)
  QUEUED --> RUNNING: worker claims lease
  RUNNING --> SUCCEEDED: output valid, committed
  RUNNING --> WAITING_APPROVAL: tool call needs approval
  WAITING_APPROVAL --> QUEUED: approved
  WAITING_APPROVAL --> CANCELLED: rejected / expired (policy)
  RUNNING --> RETRY_SCHEDULED: retryable failure, attempts left
  RETRY_SCHEDULED --> QUEUED: backoff elapsed
  RUNNING --> FAILED: non-retryable failure
  RUNNING --> DEAD_LETTERED: retryable failure, attempts exhausted
  RUNNING --> QUEUED: lease expired (crash) — reaper
  PENDING --> CANCELLED
  QUEUED --> CANCELLED
  RUNNING --> CANCELLED: cooperative cancel at checkpoint
  RETRY_SCHEDULED --> CANCELLED
  DEAD_LETTERED --> QUEUED: manual retry (operator)
  DEAD_LETTERED --> CANCELLED: discarded (operator)
  FAILED --> QUEUED: manual retry (operator)
  SUCCEEDED --> [*]
  CANCELLED --> [*]
```

| Status | Terminal | Meaning |
|---|---|---|
| `PENDING` | no | Persisted; not yet dispatched (enqueue happens after commit) |
| `QUEUED` | no | Job exists (or will be reconciled) in `agent.<key>` queue |
| `RUNNING` | no | Claimed by a worker holding a lease (`lease_owner`, `lease_expires_at`) |
| `WAITING_APPROVAL` | no | Checkpointed; blocked on an approval |
| `RETRY_SCHEDULED` | no | Will be re-queued at `next_attempt_at` |
| `SUCCEEDED` | yes | Output validated and committed |
| `FAILED` | yes* | Non-retryable failure (bad input, schema violation after repair, refusal, policy hard-deny) |
| `DEAD_LETTERED` | yes* | Retryable failures exhausted all attempts |
| `CANCELLED` | yes | Cancelled by operator, rejection, budget exhaustion (`BudgetExhaustedError`) or parent cancellation |

\* Terminal for automation; an operator may manually retry (creates a new execution, same task).

Allowed transitions are declared once (`TASK_TRANSITIONS`, `@growthpilot/control-plane`). Every change
is made under a row lock or as a **compare-and-set** (`UPDATE … WHERE id=$1 AND status=$from`). A transition that loses the race is a
no-op — this is the core of concurrency safety.

## 3. Execution lifecycle

```
claim:   UPDATE tasks SET status='RUNNING', lease_owner=$worker, lease_expires_at=now()+lease
         WHERE id=$task AND status='QUEUED'   → 0 rows ⇒ someone else has it; ack job, stop
create agent_execution (attempt = previous + 1, agent_version_id, model config snapshot)
heartbeat every lease/3: extend lease_expires_at; also checks cancel_requested
steps:   each model turn / tool call persisted before proceeding
finish:  single transaction → outputs + domain writes + outbox events + execution status + task status
```

Execution statuses: `RUNNING`, `SUCCEEDED`, `FAILED`, `TIMED_OUT`, `CANCELLED`, `SUSPENDED`
(suspended = checkpointed for approval), `ABANDONED` (lease expired; set by reaper).

## 4. Timeouts

| Timeout | Default | On expiry |
|---|---|---|
| Per model call | SDK timeout (stream for long outputs) | Retryable error |
| Per tool call | Tool-defined (e.g. 30 s fetch) | Error tool_result to model; counts toward tool error limit |
| Execution wall clock (`limits.timeoutMs`) | Agent-defined | Execution `TIMED_OUT` → retryable |
| Lease | 60 s, heartbeat every 20 s | Reaper marks execution `ABANDONED`, task back to `QUEUED` (counts as an attempt) |
| Approval wait | Tenant policy (default 7 days) | Approval `EXPIRED` → task `CANCELLED` (reason recorded) |

A resumed attempt continues the recorded turns of the preceding interrupted or retryably failed
attempts of the same agent version. After a non-retryable failure, or a version change, the
conversation starts afresh.

## 5. Failure classification & retries

| Class | Examples | Handling |
|---|---|---|
| Retryable | 429/5xx/overloaded from Claude or providers, network errors, timeouts, lease loss | Exponential backoff with jitter: `base × 2^(attempt-1)`, capped; `RETRY_SCHEDULED` |
| Non-retryable | Input schema invalid, output invalid after one repair turn, model refusal, policy hard-deny, tenant/agent disabled, budget exhausted | `FAILED` (or `CANCELLED` for budget/disabled) |
| Poison | Same task crashes the worker repeatedly | Dead-lettered after `maxAttempts`; the agent pauses if > N dead letters/hour |

The Anthropic SDK's own retries (default 2) apply *inside* a step; task-level retries are separate
and resume from the last checkpoint rather than restarting from scratch.

## 6. Cancellation

1. Operator (or parent cancellation, or budget exhaustion) sets `tasks.cancel_requested_at`.
2. `PENDING`/`QUEUED`/`RETRY_SCHEDULED`/`WAITING_APPROVAL` → `CANCELLED` immediately (CAS).
3. `RUNNING`: the worker's heartbeat sees the flag and aborts the `AbortSignal`; the loop stops at the
   next checkpoint (an in-flight model call is aborted; an in-flight external side effect is allowed
   to finish and is recorded, never left ambiguous).
4. Child tasks in the same workflow run are cancelled transitively when the run is cancelled.

## 7. Recovery guarantees

| Failure | Recovery |
|---|---|
| Worker process crash | Lease expires → another worker takes the redelivered job, marks the old execution `ABANDONED` and resumes from the checkpoint (IMPLEMENTED); the scheduler's reaper and reconciler cover a lost job (IMPLEMENTED) |
| Whole host restart | Same as above after containers restart (`restart: unless-stopped`) |
| Redis data loss | The reconciler re-enqueues `PENDING`/`QUEUED`/overdue `RETRY_SCHEDULED` tasks and unrouted events from PostgreSQL (IMPLEMENTED) |
| Duplicate job delivery | CAS claim fails for the duplicate; it is acked and dropped |
| Crash after side effect, before step persisted | Tool idempotency key makes re-execution safe (provider-level idempotency where supported; otherwise a pre-write `tool_calls` row in state `STARTED` blocks re-execution and flags for human review) |
| Approval granted while worker down | The task is `QUEUED` with the decision; its job waits in the queue, or the reconciler adds it |

## 8. Approval lifecycle

`PENDING → APPROVED | REJECTED | EXPIRED | CANCELLED`. Each approval stores the exact proposed action
(tool key, validated input, preview), the policy decision that required it, requester (agent +
execution), approver, decision reason and timestamps. Approval applies only to that exact action
payload (hash-bound); if the agent's input changes, a new approval is required.

**As built (GP-1.19).** `GET /approvals` and `GET /approvals/{id}` show the exact action, the agent
and version, and the policy reason. `approve` and `reject` require a reason. The decision, the task's
next state, `APPROVAL_RESOLVED` and the audit entry commit together; a resumed task is then queued.

| Situation | Result |
|---|---|
| Approved, nothing else pending | Task `QUEUED`; it resumes from its checkpoint, and the pause does not use up an attempt |
| Rejected or expired | Task `CANCELLED` (`ApprovalNotGranted`); the waiting call is recorded as `DENIED` |
| Decided before the execution has recorded that it paused | The task moves on when the execution ends |
| Decided after the expiry time | The approval is recorded `EXPIRED` and the request is refused |
| Stored action no longer matches its hash | Refused |
| Task cancelled | Pending approvals become `CANCELLED` |
