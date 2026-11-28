# GrowthPilot AI — Product Requirements Document

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Status:** DOCUMENTED · **Authoritative for:** functional & non-functional requirements, MVP acceptance

Related: [PRODUCT.md](PRODUCT.md) · [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) · [TASKS.md](TASKS.md) · [agents/](agents/)

## 1. Scope

This PRD covers the platform through **Phase 6** at requirement level and specifies the **MVP**
(end of Phase 2) in detail. Requirement IDs are stable; tasks in [TASKS.md](TASKS.md) reference them.

Priority: **P0** = MVP (Phases 1–2), **P1** = Phases 3–4, **P2** = Phases 5–6.

## 2. Personas

| Persona | Description | Phase |
|---|---|---|
| **Operator (Owner)** | Solo founder running the dev business; configures goals, policies, approves actions | P0 |
| **Tenant Admin** | Manages users, integrations, budgets for a tenant | P1 |
| **Reviewer** | Team member who reviews leads/drafts but cannot change policy | P1 |
| **Platform Admin** | GrowthPilot staff operating the SaaS (no default access to tenant business data) | P2 |

## 3. Functional requirements

### 3.1 Identity, tenancy, access

| ID | Requirement | Pri |
|---|---|---|
| FR-AUTH-1 | Users register and sign in with email + password; sessions are server-side, httpOnly, secure cookies | P0 |
| FR-AUTH-2 | Users can sign out; sessions expire (idle and absolute timeouts) and can be revoked | P0 |
| FR-AUTH-3 | Password reset by email token (Mailpit locally) | P1 |
| FR-AUTH-4 | SSO / OIDC sign-in | P2 |
| FR-TEN-1 | A signed-in user can create a tenant and becomes its OWNER | P0 |
| FR-TEN-2 | Every business record belongs to exactly one tenant; no cross-tenant reads/writes | P0 |
| FR-TEN-3 | Tenant owners invite members with a role (OWNER, ADMIN, OPERATOR, VIEWER) | P1 |
| FR-RBAC-1 | API enforces role permissions per endpoint (see [SECURITY.md](SECURITY.md) §4) | P0 |

### 3.2 Agent control plane

| ID | Requirement | Pri |
|---|---|---|
| FR-REG-1 | The system maintains a registry of production agents (key, type, version, capabilities, tools, schemas, status) | P0 |
| FR-REG-2 | Operators can view registered agents and enable/disable each per tenant | P0 |
| FR-REG-3 | Operators can configure per-agent autonomy level and budget per tenant | P1 (L1 default only in P0) |
| FR-TASK-1 | Operators can create a task for an agent with validated structured input | P0 |
| FR-TASK-2 | Tasks have a persistent lifecycle (see [AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md)) visible in UI and API | P0 |
| FR-TASK-3 | Operators can cancel a task; running executions stop at the next safe checkpoint | P0 |
| FR-TASK-4 | Failed tasks are retried per agent retry policy, then dead-lettered and surfaced for review | P0 |
| FR-TASK-5 | Tasks interrupted by a crash/restart are recovered automatically | P0 |
| FR-TASK-6 | Operators can retry a dead-lettered task manually | P0 |
| FR-WF-1 | Operators can start a *prospecting workflow run* (criteria + budget) that chains Prospecting → Website Audit → Lead Qualification via events | P0 |
| FR-SCHED-1 | Operators can schedule recurring tasks/workflow runs (cron) | P2 (infrastructure P0) |
| FR-EVT-1 | Agents publish versioned domain events; downstream tasks are created via subscriptions under policy | P0 |
| FR-APR-1 | Actions requiring approval create an approval request; operators approve/reject with a reason | P0 |
| FR-APR-2 | Approval decisions resume or cancel the waiting task | P0 |
| FR-MON-1 | Operators can view execution history: steps, tool calls, policy decisions, tokens, cost, errors | P0 |
| FR-MON-2 | Operators see agent health (success rate, latency, queue depth, failures) on a dashboard | P0 (basic) |

### 3.3 Business capabilities (by agent)

| ID | Requirement | Agent | Pri |
|---|---|---|---|
| FR-PROS-1 | Discover businesses matching criteria (industry, geography, size signals) from permitted sources | Prospecting | P0 |
| FR-PROS-2 | Create/update company records with official website and source evidence; deduplicate by normalised domain | Prospecting | P0 |
| FR-PROS-3 | Record publicly listed business contact points and, where reliable, decision-makers, with provenance | Prospecting | P0 |
| FR-AUD-1 | Audit a company website for technical, performance, UX, conversion and missing-functionality issues | Website Audit | P0 |
| FR-AUD-2 | Every finding cites evidence (URL, captured excerpt/metric, capture time) | Website Audit | P0 |
| FR-QUAL-1 | Score each lead on service fit, need, buying signals, budget indicators and reachability with weights from tenant config | Lead Qualification | P0 |
| FR-QUAL-2 | Each score component references evidence items; unsupported components are scored "unknown", not guessed | Lead Qualification | P0 |
| FR-QUAL-3 | Leads are prioritised and presented for human review; operator can accept, reject or override with reason | Lead Qualification | P0 |
| FR-MKT-1 | Produce market opportunity reports with segment recommendations | Market Intelligence | P1 |
| FR-OUT-1 | Generate personalised outreach drafts grounded in audit/qualification evidence | Outreach | P1 |
| FR-OUT-2 | Run approved campaigns within send limits, schedules and jurisdiction rules | Outreach | P1 |
| FR-OUT-3 | Maintain a tenant suppression list; unsubscribe honoured immediately | Outreach | P1 |
| FR-ENG-1 | Ingest replies from authorised mailboxes, classify intent/objection, propose responses, escalate | Engagement | P1 |
| FR-PROP-1 | Generate proposals/SOWs from requirements using tenant pricing policies; pricing exceptions need approval | Proposal | P1 |
| FR-GA-1 | Analyse campaign, funnel, cost and segment performance; propose strategy changes as reviewable recommendations | Growth Analyst | P1 |

### 3.4 Platform & SaaS

| ID | Requirement | Pri |
|---|---|---|
| FR-USE-1 | Every LLM call and paid tool call records tokens/units and estimated cost per tenant, agent, task | P0 |
| FR-BUD-1 | Per-tenant and per-workflow-run budgets stop execution when exhausted | P0 |
| FR-INT-1 | Integrations are registered per tenant with credentials stored encrypted, never exposed to the LLM | P1 |
| FR-BILL-1 | Subscription plans, usage limits, billing | P2 |

## 4. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-SEC-1 | Tenant isolation enforced by PostgreSQL row-level security in addition to application scoping |
| NFR-SEC-2 | All external side effects pass through the policy engine; denial is the default |
| NFR-SEC-3 | External content is isolated in prompts and never granted instruction authority |
| NFR-SEC-4 | No secrets in Git, images or logs; secrets via environment/secret store only |
| NFR-REL-1 | No accepted task is lost on process crash, container restart or Redis data loss (PostgreSQL is source of truth) |
| NFR-REL-2 | Event consumers are idempotent; duplicate delivery causes no duplicate side effects |
| NFR-REL-3 | External side-effecting tool calls carry idempotency keys |
| NFR-OBS-1 | Every execution is traceable end-to-end via correlation ID and OpenTelemetry trace |
| NFR-OPS-1 | `docker compose up --build -d` from a fresh clone starts the full local environment |
| NFR-OPS-2 | The host needs only Docker, Compose v2, Git, an editor (and Claude Code for development) |
| NFR-PERF-1 | API p95 latency < 300 ms for non-LLM endpoints at MVP load (single tenant, ≤ 10 concurrent executions) |
| NFR-COST-1 | Model selection is per agent/step configurable; the cheapest adequate tier is the default |
| NFR-PRIV-1 | Personal data is minimised, retention-limited and deletable per tenant request |
| NFR-TEST-1 | CI runs unit, integration and contract tests in Docker without real third-party credentials |

## 5. MVP acceptance criteria (end of Phase 2)

The MVP is accepted when **all** of the following are demonstrated in the Docker local environment
and covered by automated tests where marked (T). Each maps to [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) exit criteria.

| # | Criterion | Evidence of acceptance |
|---|---|---|
| 1 | User authentication | Register, sign in, sign out; protected endpoints reject anonymous requests (T) |
| 2 | Tenant creation | New tenant created; second tenant cannot read first tenant's data (T, RLS test) |
| 3 | Agent registry | Prospecting, Website Audit, Lead Qualification visible with versions and tools (T) |
| 4 | Task creation | Operator creates a prospecting workflow run with validated input (T) |
| 5 | Prospecting Agent execution | Run produces ≥ 1 company with source evidence, dedup by domain (T with fake providers; manual with real provider) |
| 6 | Website Audit Agent execution | Each discovered company with a website receives an audit with evidenced findings (T) |
| 7 | Lead Qualification Agent execution | Each audited company receives a scored qualification (T) |
| 8 | Structured event communication | PROSPECT_DISCOVERED → WEBSITE_AUDIT_REQUESTED → WEBSITE_AUDIT_COMPLETED → LEAD_QUALIFIED observed in event log with shared correlation ID (T) |
| 9 | Persistent execution state | Task, execution, steps and outputs persisted; visible after full stack restart (T) |
| 10 | Execution history | UI shows steps, tool calls, policy decisions, tokens and cost per execution |
| 11 | Evidence-backed lead scoring | Output schema rejects score components without evidence references (T) |
| 12 | Human review | Operator accepts/rejects/overrides qualified leads with a reason; recorded in audit log (T) |
| 13 | Task recovery | Killing the agent-runtime container mid-execution results in the task being resumed or retried, not lost (T, chaos test) |
| 14 | Basic agent monitoring | Dashboard shows per-agent success/failure counts, latency, queue depth, cost |
| 15 | Docker-based local execution | Fresh clone → `docker compose up --build -d` → all services healthy; `make test` passes |

## 6. Out of scope for MVP

Sending any external message; mailbox ingestion; LinkedIn; proposals; billing; multiple users per
tenant (schema supports it, UI does not); L2/L3 autonomy; production deployment.

## 7. Assumptions & constraints

- Solo operator: operational burden must stay low (few services, managed backups later).
- Third-party API access is **not assumed**; each provider is verified before implementation ([INTEGRATIONS.md](INTEGRATIONS.md)).
- Prices are estimates until verified ([COST_MODEL.md](COST_MODEL.md)).
