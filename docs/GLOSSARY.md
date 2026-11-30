# GrowthPilot AI — Glossary

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Authoritative for:** terminology used in code and docs

| Term | Definition |
|---|---|
| **Action class** | Category of a tool operation used by the policy engine: `INTERNAL_READ`, `INTERNAL_WRITE`, `EXTERNAL_READ`, `EXTERNAL_COMMUNICATION`, `CALENDAR_WRITE`, `FINANCIAL`, `CONTRACTUAL`, `IRREVERSIBLE` |
| **Agent definition** | The code declaration of a production agent via `defineAgent()` |
| **Agent execution** | One attempt to perform an agent task (`agent_executions`). Equivalent to a "task attempt" |
| **Agent key** | Stable snake_case identity of a production agent (e.g. `lead_qualification`) |
| **Agent task** | Runtime unit of work for one production agent (`tasks`). Statuses: `PENDING, QUEUED, RUNNING, WAITING_APPROVAL, RETRY_SCHEDULED, SUCCEEDED, FAILED, DEAD_LETTERED, CANCELLED` |
| **Agent version** | Immutable snapshot of an agent's instructions, schemas, tools, model tier and limits (`agent_versions`) |
| **Approval** | Recorded human decision on a specific proposed action, bound to its payload hash |
| **Autonomy level** | L1 (independent internal execution), L2 (conditional execution within authorised campaigns/workflows), L3 (advanced autonomy within tenant policy) |
| **Budget** | Cost ceiling (micro-USD) at execution, workflow-run, agent-daily or tenant-monthly level |
| **Campaign** | A tenant's effort towards one objective, to which prospects are enrolled |
| **Chain start** | A root task created from an event no task caused (ADR-0022) |
| **Completion** | The domain writes a module registers for an agent, committed with a task's success |
| **Contact** | A person at a company |
| **Conversation** | One thread with one contact on one channel |
| **Campaign authorisation** | Owner-granted, scoped, expiring permission that enables L2 external communication for a campaign |
| **Checkpoint** | Persisted execution step from which an execution can resume |
| **Claude Code development subagent** | A helper defined in `.claude/agents/` used by engineers while developing. **Not** part of the product |
| **Control plane** | Registry, task service, policy engine, budget service, approval service, event outbox — shared modules that govern agents |
| **Correlation ID** | ID shared by all events/tasks of one workflow run |
| **Causation ID** | ID of the event/task that directly caused an event/task |
| **Dead letter** | Task whose retryable failures exhausted all attempts (`DEAD_LETTERED`) |
| **Dedupe key** | Per-tenant unique key preventing duplicate task creation |
| **Engineering task** | Backlog item in TASKS.md, ID `GP-<phase>.<nn>`, statuses `NOT_STARTED, READY, IN_PROGRESS, BLOCKED, IN_REVIEW, COMPLETED` |
| **Event** | Immutable, versioned domain fact in the envelope defined in EVENT_CONTRACTS.md |
| **Evidence claim** | A typed statement quoting a source message exactly (`evidence_claims`), stated or inferred, and unverified until a person decides |
| **Evidence item** | Captured, attributable source material (URL, time, excerpt/metric, hash) that supports a claim. For conversations the source is the message itself |
| **Execution step** | One model turn or tool result within an execution (`execution_steps`) |
| **External content** | Any data originating outside GrowthPilot's control (websites, emails, search results, directories, LLM output). Always untrusted |
| **GrowthPilot production agent** | An autonomous application component in `packages/agents/` executed by `agent-runtime` |
| **Lead** | A company being pursued by a tenant (`leads`), with a stage |
| **Lead stage** | `PROSPECT, AUDITED, QUALIFIED, DISQUALIFIED, IN_REVIEW, CONTACTED, ENGAGED, OPPORTUNITY, WON, LOST, ARCHIVED` |
| **Lease** | Time-bounded claim of a RUNNING task by a worker, extended by heartbeats |
| **Operator** | Human user of a tenant (typically the owner) |
| **Outbox** | The `events` table, written transactionally and relayed to the queue |
| **Opt-out** | A request not to be contacted again |
| **Policy decision** | Recorded result (`ALLOW`/`DENY`/`REQUIRE_APPROVAL`) of evaluating an action request |
| **Policy engine** | Deterministic code module that evaluates every side effect and task creation |
| **Prospect** | A lead in stage `PROSPECT` (discovered, not yet qualified) |
| **Source message** | A stored conversation message; never changed |
| **Subscription** | Code-declared rule that turns an event into a downstream task |
| **Suppression** | An entry forbidding contact with a contact, address or domain (`suppression_list`) |
| **Tenant** | An isolated customer account; customer zero is tenant #1 |
| **Tier (model)** | `fast`, `standard`, `deep` — mapped to model IDs by configuration |
| **Tool** | Typed capability an agent can request; executed only via the Tool Gateway |
| **Tool Gateway** | The single component that executes tools after policy evaluation |
| **Workflow run** | Correlated set of tasks pursuing one goal with a shared budget (`workflow_runs`) |
| **micros** | Integer micro-units of currency (1 USD = 1,000,000 micros) |
