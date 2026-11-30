# GrowthPilot AI — API Design

**Doc version:** 0.3.0 · **Last reviewed:** 2026-12-01 · **Status:** conventions partly IMPLEMENTED; see CURRENT.md · **Authoritative for:** REST conventions, auth transport, error format, resource catalogue

Related: [ARCHITECTURE.md](ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) · [DATABASE_DESIGN.md](DATABASE_DESIGN.md) · [EVENT_CONTRACTS.md](EVENT_CONTRACTS.md)

## 1. Conventions

| Topic | Rule |
|---|---|
| Style | REST over HTTPS, JSON. Base path `/api/v1`. Breaking changes → `/api/v2` |
| Naming | Plural kebab-case resources (`/workflow-runs`), camelCase JSON fields, ISO-8601 UTC timestamps |
| Validation | Every request body/query/param validated by a Zod schema from `packages/contracts`; unknown fields, the NUL character and unpaired surrogates are rejected |
| Tenant context | Derived from the session's active membership. Clients send `X-Tenant-Id`; the API verifies it matches an active membership for the user and rejects mismatches (403). Tenant ID is never trusted from a body |
| Authentication | Server-side session; `__Host-gp_session` cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`. Local plain-HTTP development uses `gp_session` without `Secure` |
| CSRF | `X-CSRF-Token` (value of the `__Host-gp_csrf` cookie, or `gp_csrf` in development; verified against the session) on authenticated state-changing requests; JSON bodies only; `SameSite` and `Origin` checks ([SECURITY.md](SECURITY.md) §3) |
| Idempotency | `Idempotency-Key` header required for workflow-run, task and campaign creation and prospect import (conversations, messages and suppressions are recognised by their own identifiers); replays return the stored response for 24 h; reuse for a different request returns `IDEMPOTENCY_MISMATCH` |
| Pagination | Cursor-based: `?limit=50&cursor=<opaque>` → `{ data: [...], nextCursor }`; max limit 200 |
| Filtering/sorting | Explicit allow-listed query params per endpoint (`?status=RUNNING&agentKey=prospecting&sort=-createdAt`) |
| Rate limits | `429` with `Retry-After`. Per IP and per account for sign-in and registration; per tenant for starting work (task, workflow run and manual retry together: 30 a minute and 1000 a day by default) and for importing prospects, conversations and messages (together 120 a minute and 5000 a day). Other routes are not limited yet |
| Errors | RFC 9457 `application/problem+json` (below) |
| Docs | OpenAPI 3.1 generated from Zod contracts; served at `/api/docs` in dev only |
| Versioned contracts | Response DTOs are contracts; contract tests snapshot them |

### Error format

```json
{
  "type": "https://growthpilot.dev/problems/validation-error",
  "title": "Request validation failed",
  "status": 422,
  "detail": "input.maxProspects must be ≤ 100",
  "instance": "/api/v1/workflow-runs",
  "code": "VALIDATION_ERROR",
  "errors": [{ "path": "input.maxProspects", "message": "Must be ≤ 100" }],
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736"
}
```

Codes: `VALIDATION_ERROR (422)`, `UNAUTHENTICATED (401)`, `FORBIDDEN (403)`, `NOT_FOUND (404)` (also
used for other tenants' resources — never reveal existence), `CONFLICT (409)` (state transition
invalid, duplicate), `IDEMPOTENCY_MISMATCH (422)`, `RATE_LIMITED (429)`, `BUDGET_EXHAUSTED (402)`,
`INTERNAL (500)`.

## 2. Resource catalogue

Roles: O=OWNER, A=ADMIN, P=OPERATOR, V=VIEWER. Phase = first delivery.

### Auth & tenancy

| Method & path | Purpose | Roles | Phase |
|---|---|---|---|
| `POST /auth/register` | Create user (no automatic sign-in; closed by default in production) | public (rate-limited) | 1 |
| `POST /auth/login` / `POST /auth/logout` | Session lifecycle | public / any | 1 |
| `GET /auth/me` | Current user, memberships, active tenant | any | 1 |
| `POST /tenants` | Create tenant (caller becomes OWNER; session rotated, new CSRF token returned) | authenticated | 1 |
| `GET /tenants/current` · `PATCH /tenants/current` | Read/update the tenant profile: name, autonomy default (only 1 until Phase 3), monthly budget. ICP, services and jurisdiction settings arrive in GP-2.05 | V / O,A | 1 |
| `GET/POST/PATCH/DELETE /tenants/current/members` | Membership management | O,A | 3 |

### Agents & control plane

| Method & path | Purpose | Roles | Phase |
|---|---|---|---|
| `GET /agents` | Registry: agents, current versions, capabilities, tools, tenant settings (health: `GET /monitoring/agents`) | V | 1 |
| `GET /agents/{key}` · `GET /agents/{key}/versions` | Detail & version history | V | 1 |
| `PATCH /agents/{key}/config` | Enable/disable, pause or resume, autonomy override (only 1 until Phase 3), daily budget, disabled tools, pinned version | O,A | 1 |
| `POST /workflow-runs` | Start a workflow run (e.g. `prospecting_run`) | O,A,P | 2 (`diagnostic_run` in 1) |
| `GET /workflow-runs` · `GET /workflow-runs/{id}` | List/detail incl. task graph, spend | V | 1 |
| `POST /workflow-runs/{id}/cancel` | Cancel run and descendants | O,A,P | 1 |
| `POST /tasks` | Create a single agent task (`403` for the diagnostic agent where it is switched off, the default in production; so are `POST /workflow-runs` of `diagnostic_run` and retries) | O,A,P | 1 |
| `GET /tasks` · `GET /tasks/{id}` | List/detail: status, attempts, output, last error, `parentTaskId` and `depth` (the task graph); detail adds executions | V | 1 |
| `POST /tasks/{id}/cancel` · `POST /tasks/{id}/retry` | Cancel; manual retry of FAILED/DEAD_LETTERED | O,A,P | 1 |
| `GET /executions/{id}` | One attempt: status, agent version, models, tokens, cost, trace ID, tool calls (input, result, approval) and policy decisions | V | 1 |
| `GET /executions/{id}/steps` | Its conversation: request, model turns and tool results, without the provider’s raw payload. Not paginated (bounded by the agent’s turn limit); empty after retention | V | 1 |
| `GET /approvals?status=PENDING` · `GET /approvals/{id}` | Approval inbox: action, agent, policy reason, whether the caller may decide | V | 1 |
| `POST /approvals/{id}/approve` · `POST /approvals/{id}/reject` | Resolve with `{ reason }`; `409` if already decided or expired | O,A,P (`FINANCIAL`, `CONTRACTUAL`, `IRREVERSIBLE`, pricing exceptions: O only) | 1 |
| `GET /events?correlationId=` | Event log for a run | V | 1 |
| `GET /monitoring/agents?windowMinutes=` · `GET /monitoring/queues` | The tenant’s agent health, alerts, waiting work and cost ([OBSERVABILITY.md](OBSERVABILITY.md) §5) | V | 1 |
| `GET /usage?from&to&groupBy=agent\|model\|day\|workflow_run` | Tokens and cost, default last 30 days, at most 366 | O,A | 1 |
| `GET/POST/PATCH /schedules` | Recurring runs | O,A | 5 (engine 1) |

### Growth pipeline (GP-2.18, GP-2.19, GP-2.21) — IMPLEMENTED

| Method & path | Purpose | Roles |
|---|---|---|
| `POST /campaigns` · `GET /campaigns` · `GET /campaigns/{id}` | Campaign name and objective | O,A,P / V |
| `POST /prospects` | Import `{ campaignId?, company, contact }`. A contact is recognised by email and a company by domain; existing records are not changed (`created: false`). `409` if the address belongs to another company | O,A,P |
| `GET /prospects?campaignId=` · `GET /prospects/{id}` | Company, contacts with `suppressed`, campaigns | V |
| `POST /conversations` | Import a thread `{ prospectId, contactId, campaignId?, channel, externalId }`; repeating it returns it (`created: false`); other participants: `409`. Enrols the prospect in the campaign | O,A,P |
| `GET /conversations?campaignId=&prospectId=` · `GET /conversations/{id}` | Threads, with contact and company names; detail includes the contact | V |
| `POST /conversations/{id}/messages` | Import `{ externalId, direction, subject?, body, occurredAt }` (plain text, ≤ 20 000 characters). The same message again returns it; a different one under that identifier: `409`. Inbound: opt-out check and `REPLY_RECEIVED` | O,A,P |
| `GET /conversations/{id}/messages` | Oldest first, by `occurredAt` | V |
| `GET /conversations/{id}/claims` | Evidence claims in the order recorded: type, quote and offsets (characters), stated or inferred, model confidence and explanation, verification | V |
| `POST /evidence-claims/{id}/confirm` · `/reject` | A person's decision; may be changed, each change audited. Rejecting an opt-out claim lifts no suppression | O,A,P |
| `POST /suppressions` · `GET /suppressions` | Add `{ kind: EMAIL\|DOMAIN\|CONTACT, value }`; list newest first. Entries cannot be changed or removed | O,A,P / V |

The three import routes answer `403` where `PIPELINE_IMPORT_ENABLED` is off (the default in
production). Adding a suppression is never switched off.

### Business data

| Method & path | Purpose | Roles | Phase |
|---|---|---|---|
| `GET /leads` · `GET /leads/{id}` | Leads with score, tier, stage, qualification, audit summary | V | 2 |
| `POST /leads/{id}/review` | Accept / reject / override score with reason | O,A,P | 2 |
| `GET /companies/{id}` · `GET /companies/{id}/audits` · `GET /audits/{id}` | Company, audits, findings with evidence | V | 2 |
| `GET /evidence/{id}` | Evidence item (sanitised excerpt, source URL, capture time) | V | 2 |
| `PATCH /campaigns/{id}` · `POST /campaigns/{id}/authorise` | Campaign changes; authorisation is O-only and audited | O,A,P / O | 2 (DI-2, DI-4) |
| `GET/POST/PATCH /proposals` · `GET/PATCH /deals` | Commercial | O,A,P | 4 |
| `GET/POST/DELETE /integrations` | Connect/disconnect providers (OAuth flows) | O,A | 3 |

### Operational

`GET /health/live` (process up), `GET /health/ready` (DB + Redis reachable, migrations current) —
unauthenticated, no sensitive detail; exposed only on the internal network in production except via the reverse proxy health route.

A resumed attempt answers calls that an earlier one requested. `GET /executions/{id}` returns them
too, marked `requestedHere: false`. Step text and tool results are untrusted data: clients show them
as text and never interpret them.

**Browser access.** The console calls the API through its own origin: the web server forwards
`/api/v1/*` with an allow-list of headers and a 100 KB body limit, and forwards no client address.
The API makes every authentication and authorisation decision. No cross-origin (CORS) access is
granted.

## 3. Real-time updates

MVP: the console polls (every 1.5–10 seconds, depending on the page and whether work is active). Phase 3+: Server-Sent
Events `GET /stream?topics=…` backed by Redis pub/sub, tenant-filtered server-side. WebSockets are
not needed for the foreseen use cases.
