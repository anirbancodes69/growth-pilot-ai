# Phase 0 Audit — Autonomous Growth Pipeline + Mom Test Intelligence

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Status:** audit and proposal, awaiting owner decisions · **Audited:** commit `61f60d8` on `feature/GP-1.22-1.24-phase-1-completion`

This is a snapshot and a proposal. It changes no scope, requirement or task status. Where it and an
authoritative document ([index](../README.md)) disagree, the authoritative document wins until the
owner accepts a change. The phase plan and decisions are maintained in
[GROWTH_PIPELINE_PLAN.md](../GROWTH_PIPELINE_PLAN.md); §10–11 below show them as first proposed.

Pipeline phases proposed here are named **DI-0 … DI-6** (discovery intelligence), because the
requested "Phase 0–6" would collide with the repository's roadmap phases and `GP-<phase>.<nn>` IDs.

## 1. Verdict

1. **The control plane is real and reusable.** Tasks, checkpoints, retries, recovery, policy checks,
   approvals, budgets, outbox events, tenant isolation and an operator console are implemented.
2. **The growth pipeline does not exist.** There is no business agent, no business table, no external
   integration and no business screen. All ten requested stages are missing; only their
   infrastructure is partly there.
3. **No outreach or reply channel exists.** "Support existing outreach channels only" currently means
   none. Mailpit runs in development, but no code sends to or reads from it.
4. **The requested sequence omits prospect discovery.** Stage 2 assumes discovery, website analysis
   and qualification exist. They are the unbuilt roadmap Phase 2 (GP-2.01–2.14), and provider choice
   (OD-002) is open.
5. **Five platform seams must change before business agents fit** (§7, C2–C6).
6. **Evidence intelligence can be built first**, with no external provider, on imported prospects and
   conversations. That is the recommended start.

## 2. Existing architecture

```mermaid
flowchart LR
  op([Operator]) --> web[web · Next.js console]
  web -->|same-origin proxy| api[api · NestJS /api/v1]
  api --> pg[(PostgreSQL 17 · forced RLS)]
  api --> redis[(Redis · BullMQ)]
  sch[scheduler · one leader] --> pg
  sch -->|outbox relay, reconcilers| redis
  redis -->|agent.key and events queues| rt[agent-runtime]
  rt --> loop[agent loop · checkpointed] --> meter[budget meter] --> llm[simulated or Claude API]
  loop --> gw[Tool Gateway] --> policy[policy engine · default deny]
  gw -->|approval required| pg
  rt --> router[event router · subscriptions] --> pg
```

| Package or service | Role | State |
|---|---|---|
| `apps/api` | Accounts, tenants, roles, agents, runs, tasks, executions, approvals, usage, monitoring | IMPLEMENTED |
| `apps/web` | Operator console | IMPLEMENTED (platform screens only) |
| `services/agent-runtime` | Queue consumers, executor, event routing | IMPLEMENTED |
| `services/scheduler` | Relay, lease reaper, reconcilers, approval expiry, schedules, alerts, retention | IMPLEMENTED |
| `packages/control-plane` | Task service, Tool Gateway, approvals, outbox, router, meter, monitoring | IMPLEMENTED |
| `packages/policy` | Pure policy engine, version 1.1.0 | IMPLEMENTED |
| `packages/agent-sdk` | `defineAgent`, tools, loop, Claude and fake providers, untrusted-content wrapper | IMPLEMENTED; the Claude provider has never called the real API |
| `packages/agents` | `system_diagnostic` only, plus one diagnostic subscription | IMPLEMENTED (test fixture, not a business agent) |
| `packages/contracts`, `db`, `shared`, `config`, `platform`, `testing` | Schemas, migrations and RLS, foundations | IMPLEMENTED |
| `packages/integrations`, `services/web-inspector`, `tests/evaluation` | Provider adapters, sandboxed fetching, agent evaluation | MISSING (documented) |

## 3. Agent and workflow inventory

| Agent | State | Relevance to the pipeline |
|---|---|---|
| `system_diagnostic` 1.2.0 | IMPLEMENTED | Exercises tools, approvals, events, delegation and failure paths |
| `prospecting`, `website_audit`, `lead_qualification` | DOCUMENTED (Phase 2) | Stage 2 |
| `outreach`, `engagement` | DOCUMENTED (Phase 3) | Stages 3–8 |
| `growth_analyst` | DOCUMENTED (Phase 4) | Stages 9–10 |
| `market_intelligence`, `proposal` | DOCUMENTED (Phases 5, 4) | Not needed for this pipeline |

| Workflow capability | State |
|---|---|
| Task state machine, leases, checkpoints, resume, retry, dead letter, cancel | IMPLEMENTED |
| Workflow runs with a required budget and task cap (at most 500) | IMPLEMENTED; only kind `diagnostic_run` |
| Subscriptions turning events into follow-up tasks, with depth, cycle and dedupe guards | IMPLEMENTED; one diagnostic subscription |
| Agent-requested follow-ups (`tasks.request`) | IMPLEMENTED |
| Cron schedules | Engine IMPLEMENTED; no API creates a schedule |

## 4. Approval and policy mechanism

**What works today**

- Every tool call passes the Tool Gateway; every evaluation writes a `policy_decisions` row.
- `REQUIRE_APPROVAL` suspends the task. Approve resumes it from its checkpoint; reject or expiry
  cancels it.
- The approval is bound to a hash of tool and input. The call is evaluated again before it runs, and
  a denial that applies now overrides an earlier approval.
- Actor, time, decision, reason and payload are recorded, with an audit entry and
  `APPROVAL_RESOLVED`. Workers cannot approve or reject (database grants and restrictive policies).
- Financial, contractual, irreversible and pricing-exception actions are owner-only and can never be
  allowed automatically.

**What is switched off or unsourced** (`packages/control-plane/src/tool-gateway.ts`)

| Fact | Today | Needed for the pipeline |
|---|---|---|
| Recipient risk | `REFUSE_ALL_CONTACT`: everyone is suppressed; the runtime supplies no other assessor | Suppression, do-not-contact and jurisdiction sources |
| Platform autonomy ceiling | Constant `1` | `2` for campaign-authorised sends |
| Campaign authorisation | Always `null` | Loaded from an owner-granted record |
| Rate limited | Always `false` | Send caps and windows |
| Per-tool policy | Always `default`; tenants can only disable a tool | `require_approval` for configurable checkpoints |
| Global switch | `EXTERNAL_COMMUNICATION_ENABLED=false` by default | Stays; enabled deliberately per environment |

**Mapping the requested modes** onto the existing engine (no second approval system):

| Requested mode | Mechanism |
|---|---|
| `APPROVAL_REQUIRED` | Existing level 1: every external message needs approval. Extra checkpoints use `require_approval` |
| `AUTOPILOT` | Level 2 through an owner-granted campaign authorisation (segment, claims, channel, daily cap, window, expiry). Suppression, jurisdiction and budgets still apply; unknown jurisdiction still needs approval |
| `MANUAL` | The agent saves drafts and never calls the send tool; a person starts each send |

## 5. Database, event and API inventory

**Tables (21, migrations `0000`–`0016`), all IMPLEMENTED**

| Group | Tables |
|---|---|
| Identity | `tenants`, `users`, `memberships`, `sessions`, `audit_logs`, `idempotency_keys` |
| Registry | `agents`, `agent_versions`, `tenant_agent_configs` |
| Execution | `workflow_runs`, `tasks`, `agent_executions`, `execution_steps`, `tool_calls`, `policy_decisions`, `approvals`, `events`, `event_consumptions`, `usage_records`, `budget_reservations`, `schedules` |

No campaign, prospect, conversation, message, evidence, hypothesis, commitment or suppression table
exists. `companies` through `campaigns` and `messages` are designed in
[DATABASE_DESIGN.md](../DATABASE_DESIGN.md) §4.4 but not built.

**Events published:** `APPROVAL_REQUESTED`, `APPROVAL_RESOLVED`, `BUDGET_THRESHOLD_REACHED`,
`DIAGNOSTIC_COMPLETED`. All other catalogue entries are documented only. Delivery is at least once
with idempotent consumption.

**API (`/api/v1`)**

| Area | Endpoints |
|---|---|
| Auth, tenancy | `auth/register`, `login`, `logout`, `me`; `tenants`, `tenants/current` |
| Agents | list, detail, versions, tenant configuration |
| Work | `workflow-runs` and `tasks` (create, list, get, cancel; task retry); `executions/{id}` and `/steps` |
| Control | `approvals` (list, get, approve, reject); `usage`; `monitoring/agents`, `monitoring/queues` |
| Health | `/health/live`, `/health/ready` |
| Missing | Every business resource |

## 6. Frontend inventory

| Screen | State | Reuse |
|---|---|---|
| Sign-in, registration, workspace creation | IMPLEMENTED | As is |
| Runs, task graph, task and execution detail | IMPLEMENTED (start form is diagnostic only) | Pipeline progress |
| Approvals inbox | PARTIAL for this goal: raw JSON payload, reason, agent version, cost; "waiting only" toggle shows history | Extend with message preview, prospect context, evidence, resolver |
| Dead letters, agent settings, monitoring | IMPLEMENTED | Failure visibility |
| Tenant settings, usage report, members | MISSING | Campaign budgets need settings |
| Campaigns, customer intelligence, hypotheses, insights | MISSING | New |

The console polls every 1.5–10 seconds; there is no push channel.

### Scaffolding that can look like features

- Permissions with no endpoint: `lead:review`, `autonomy:elevate`, `integration:manage`,
  `member:manage`, `tenant:administer`.
- `approvals.preview` column is never written. `tenants.settings` is not exposed.
- Business entity types are listed in contracts with no tables behind them.
- pgvector is installed and unused. Mailpit runs and no code uses it.
- Documented but not found in code: OpenAPI at `/api/docs` ([API_DESIGN.md](../API_DESIGN.md) §1),
  evidence-reference verification ([AGENT_ARCHITECTURE.md](../AGENT_ARCHITECTURE.md) §3.5), alert
  e-mail to the operator, cost anomaly detection.

## 7. Risks and architectural conflicts

Verified by reading code unless marked "design". None was reproduced by a test.

| ID | Severity | Finding | Consequence and proposed resolution |
|---|---|---|---|
| C1 | High | The PRD excludes sending and mailbox ingestion from the MVP; outreach is Phase 3, after discovery (design) | Re-sequencing is an owner decision. Record it in an ADR; update PRD, roadmap and tasks |
| C2 | High | The event router creates tasks only from agent-caused events (`router.ts`) | Replies (`integration`), approvals (`system`) and campaign actions (`user`) cannot start work. Add root-task creation for those sources; the worker database policy already permits system-created root tasks |
| C3 | High | Dedupe is `consumer:entity:version` forever; the same agent and entity cannot recur in a chain; depth is at most 6 | A second reply keyed by conversation would be silently ignored. Key reply work by message, start a new chain per inbound message, keep follow-ups per campaign step |
| C4 | Medium | Every event contract embeds the entity-type list; the budget event embeds budget scopes; the checker treats any list change as breaking | Adding `evidence`, `hypothesis` or a `campaign` budget breaks published contracts. Decide: new event versions, or make entity-reference vocabulary additive by ADR |
| C5 | High | Tools receive no domain service or database handle; `AGENTS` is a static array; completion commits events and task output only | Add injected tool dependencies (agent factory) and a way to write domain rows atomically with their events (completion hook or transactional tool) |
| C6 | High | Model output is checked by schema only | A fabricated quote or foreign record ID would pass. Add semantic validation: each quote must match its source message at stored offsets, and each reference must belong to the tenant and campaign |
| C7 | Medium | Only system agents may be simulated (a deliberate safeguard) | With the default `simulated` provider, business agents fail. Keep the rule; test with the fake provider in-process, and show the console with labelled seed data. Live behaviour needs a real model and OD-005 |
| C8 | High | The gateway reads recipient risk before the transaction that records the decision; the send runs after commit | An opt-out arriving in between is missed. The send path needs a locked suppression re-check immediately before dispatch |
| C9 | High | Budget exhaustion or an outage cancels or delays model tasks (design) | Opt-out must not depend on a model: detect it deterministically at ingestion, suppress in the same transaction, and block follow-ups while any inbound message is unprocessed. The model is a second net |
| C10 | Medium | One suspended task per approval; rejection cancels the task; no edit; expiry fixed at 7 days; approvals are tied to tool calls | One task per prospect per step. "Revise and resubmit" starts a new task. Campaign launch and offer changes need an owner-granted, hash-bound campaign authorisation record, invalidated by material change |
| C11 | Medium | No campaign budget; tenant and agent budgets unset by default; paid tools unmetered; a run holds at most 500 tasks | A campaign spans many runs. Add campaign limits; require budgets before autopilot |
| C12 | Medium | Real model use has open findings SR-18 and SR-29, and cancelled calls are unmetered (SR-23) | Close SR-18 and SR-29 and set a provider-side limit before real conversations |
| C13 | Medium | "Evidence item" already means captured source material; the request means typed claims from conversations | Keep one source record and add a claims layer; update the glossary |
| C14 | Medium | No payment or calendar integration | Payments and meetings are **operator-recorded** with a reference, never "system-verified" until an integration exists |
| C15 | High | Conversation text is personal data; erasure and most retention periods are unbuilt or undecided (OD-013); step content is purged after 90 days | Decide retention and deletion before importing real conversations; evidence must reference messages, never execution steps |
| C16 | High | Replies are hostile input; no injection corpus or evaluation harness exists | The execution that reads inbound text gets no send tool; add the corpus with the first extraction agent |
| C17 | Medium | `APPROVAL_REQUESTED` has no consumer; nobody is notified | "Minimal intervention" needs notification, or work waits unseen until expiry |
| C18 | High (outreach) | Legal rules are unreviewed (OD-007). Research-framed messages with a sales purpose may still count as marketing (to confirm; not legal advice) | Messages identify the sender and purpose; no real send before review |
| C19 | High (deployment) | SR-31: production database and Redis images have known vulnerabilities; nothing is deployed | Fix before any deployment; autopilot needs a running host |

## 8. Gap analysis by requested stage

| Stage | State | Reusable now | Missing | Blocked by |
|---|---|---|---|---|
| 1 Campaign configuration | MISSING | Tenants, roles, audit, validation | Campaign, segment, ICP, offer, limits, mode, hypotheses | — |
| 2 Prospect discovery | MISSING | Runs, budgets, policy | CRM schema, search provider, web-inspector, three agents, scoring | OD-002, OD-009 |
| 3 Customer research | MISSING | Untrusted-content wrapper | Research record, question generation, question checks | Stage 2 for automatic research |
| 4 Outreach drafts | MISSING | Agent loop, structured output | Messages, drafting, claim-to-evidence checks | — |
| 5 Approval checkpoint | PARTIAL | Approval engine and inbox | Campaign modes, authorisation, previews, limits | OD-011 |
| 6 Conversations | MISSING | Idempotency patterns, retries | Ingestion, threading, suppression, classification, send and read ports | OD-003, OD-007 for real mail |
| 7 Evidence extraction | MISSING | Schema validation, fake provider | Evidence model, extraction, attribution, review | OD-013 for real data |
| 8 Buying intent | MISSING | — | Signals, commitments, outcomes, rules | — |
| 9 Validation intelligence | MISSING | — | Hypothesis links, confidence rules, experiments, insights | Stage 7 |
| 10 Reporting | MISSING | Usage and monitoring patterns | Metrics, funnel, recommendations, screens | Stages 6–9 |

## 9. Proposed design

### 9.1 No new agents

Domain logic is deterministic code; model work runs inside the documented agents, so budgets, policy
and audit apply unchanged. A module cannot call a model outside an agent execution.

| Capability | Host agent | Deterministic code owns |
|---|---|---|
| Campaign hypotheses and discovery questions | `outreach` (planning input) | Question checks, versioning |
| Research and fit | `prospecting`, `website_audit`, `lead_qualification` | Deduplication, scoring |
| Drafts and follow-ups | `outreach` | Authorisation, caps, suppression, send |
| Reply analysis and evidence extraction | `engagement` | Quote verification, opt-out, stage changes |
| Hypothesis summaries and recommendations | `growth_analyst` | Counts, confidence, metrics, citation checks |

### 9.2 Evidence integrity rules

- Source messages are immutable and unique per tenant, channel and provider message ID.
- A claim stores type (the 14 requested), exact quote and offsets, directness (`STATED` or
  `INFERRED`), model confidence, explanation, hypothesis stance and verification status.
- Verification is separate from confidence: `UNVERIFIED`, `HUMAN_CONFIRMED`, `HUMAN_REJECTED`.
  A model cannot set it.
- Compliments and hypothetical interest never count as demand or raise hypothesis confidence.
- Buying intent is four separate tracks (problem evidence, interest, commitment, advancement) plus
  recorded conversion. No weighted score. Lead fit score stays separate.
- Hypothesis confidence is a rule over distinct prospects with stated, past-behaviour evidence for
  and against, shown as a category (`UNTESTED`, `WEAK`, `EMERGING`, `SUPPORTED`, `CONTRADICTED`)
  with its counts. Thresholds are to be set with the owner.
- Every recommendation cites claim IDs that code verifies.

### 9.3 Proposed entities (not final)

`campaigns` (with versioned offer, segment, ICP, limits, authorisation), `hypotheses`,
`experiments`, `companies`, `contacts`, `leads`, `campaign_leads`, `conversations`, `messages`,
`evidence_items`, `evidence_claims`, `hypothesis_evidence`, `commitments` (including outcomes and
how each was verified), `suppression_list`, `insights`. All tenant-owned, with forced RLS, composite
keys, explicit worker grants and isolation fixtures.

### 9.4 Event names

| Requested | Proposed | State |
|---|---|---|
| `PROSPECT_DISCOVERED` | same | Documented |
| `PROSPECT_QUALIFIED` | `LEAD_QUALIFIED` / `LEAD_DISQUALIFIED` | Documented |
| `RESEARCH_COMPLETED` | same | New |
| `OUTREACH_DRAFTED` | `OUTREACH_DRAFT_CREATED` | Documented |
| `APPROVAL_REQUESTED` | same | Implemented |
| `OUTREACH_APPROVED`, rejection | `APPROVAL_RESOLVED` (decision) | Implemented |
| `OUTREACH_SENT` | `MESSAGE_SENT`, plus `MESSAGE_SEND_FAILED` | Documented / new |
| `PROSPECT_REPLIED` | `REPLY_RECEIVED` | Documented |
| `EVIDENCE_EXTRACTED`, `BUYING_SIGNAL_IDENTIFIED`, `NEXT_ACTION_RECOMMENDED`, `COMMITMENT_RECORDED` | same | New |
| `CAMPAIGN_INSIGHT_UPDATED` | same | New (`CAMPAIGN_ANALYSED` stays a report event) |
| Opt-out, cancellation | `CONTACT_SUPPRESSED`, `CAMPAIGN_CANCELLED` | New |

Task failures remain task state, not domain events, as documented.

## 10. Recommended implementation plan

Each phase ends with `make lint typecheck test` passing, documentation updated and a review.

| Phase | Scope | Size | Needs first |
|---|---|---|---|
| **DI-0** Alignment | Merge PR #11; owner decisions (§11); ADRs for re-sequencing and C2, C4, C5; new task IDs | S | This report |
| **DI-1** Evidence foundation | Seams C2–C6; minimal campaign, prospect, conversation, message, evidence and suppression tables; import of prospects and conversations through the API; deterministic opt-out; extraction in `engagement`; quote verification; human confirm/reject; one minimal conversation and evidence screen; extraction and injection datasets | L | D1, D7 for real data |
| **DI-2** Discovery intelligence | Campaign setup, hypotheses, question generation and checks (no hypothetical or leading questions, no pitch in the first message), research from stored data | M | DI-1 |
| **DI-3** Conversation intelligence | Reply classification, objections, commitments, intent tracks, follow-up suggestions, hypothesis confidence rules | M | DI-1, DI-2 |
| **DI-4** Orchestration and outreach | Mail send and read ports with fake and Mailpit adapters; modes, authorisation, caps, windows, campaign limits, locked suppression check, policy version bump; notifications; stop on reply | L | D3, D5, OD-011 |
| **DI-5** Dashboard and analytics | Metrics from SQL; campaign overview, approval context, intelligence, hypotheses, funnel; raw counts, model classifications and recorded outcomes shown apart | M | DI-1–4 data |
| **DI-D** Automated discovery | GP-2.02–2.03 and 2.06–2.09: provider, web-inspector, prospecting, audit, qualification | L | OD-002, OD-009 |
| **DI-6** End-to-end validation | All eleven requested scenarios, using fake models and adapters; chaos coverage | M | All above |

Real mail (provider adapter, credentials, sending domain) and live model runs are separate, explicitly
approved steps after DI-4 (OD-003, OD-005, OD-007).

Scenario tests should arrive with the phase that creates the behaviour; DI-6 joins them end to end.

## 11. Decisions needed before DI-1

| ID | Question | Recommendation |
|---|---|---|
| D1 | Evidence first on imported data, or automated discovery first? | **Evidence first.** It needs no provider and tests the core idea on real conversations. Cost: finding prospects stays manual until DI-D |
| D2 | Extend the documented agents rather than add new ones? | **Yes** (§9.1) |
| D3 | First channel? | Fake and Mailpit adapters, plus manual import. Choose the real provider with OD-003 |
| D4 | Where should DI-D sit? | After DI-4, unless finding prospects is the larger bottleneck today |
| D5 | How far may autopilot go at first? | Approval for every message by default; autopilot off; when enabled, first messages only, with follow-ups still approved |
| D6 | May the system call the Claude API for live trials, and with what monthly limit (OD-005)? | Not until DI-1 passes with fakes and SR-18/SR-29 are closed |
| D7 | Will real conversations be imported in DI-1? How long are they kept (OD-013)? | Synthetic data until retention and deletion are decided |
| D8 | Does this pipeline replace the current MVP definition (PRD §5)? | Yes, if outreach and replies now matter more than website audit; otherwise keep both and accept a longer path |

## 12. Verification performed for this audit

Observed on 2026-11-30 at commit `61f60d8`.

| Check | Result |
|---|---|
| `make lint` | Passed |
| `make typecheck` | Passed (28 of 28 tasks) |
| `make test` (unit, integration, contract; isolated stack) | Passed: 71 files, 999 tests |
| CI on PR #11, same commit ("Verify", which runs the steps in `.github/workflows/ci.yml`, including end-to-end, image scan and production smoke test) | Success, completed 13:31 UTC |
| Development stack (`docker compose ps`) | Seven services healthy |

Not run in this audit: `make test-e2e`, `make test-chaos`, `make prod-smoke` and `make scan-images`
locally; any live model or third-party call.

Method: documentation read, then inspection of the control-plane, policy, agent SDK, agent, runtime,
scheduler, contract, database, API and web sources. Not every file was read in full; test files,
migrations and several console pages were only sampled or listed. No existing code was changed. This
audit added this file and one row in the documentation index.
