# GrowthPilot AI — Decisions Log

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Authoritative for:** index of ADRs and open decisions

ADR process: [decisions/0001-record-architecture-decisions.md](decisions/0001-record-architecture-decisions.md).

## Accepted architecture decisions

| ADR | Title | Status |
|---|---|---|
| [0001](decisions/0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](decisions/0002-modular-monolith-with-worker-processes.md) | Modular monolith codebase with separate worker processes | Accepted |
| [0003](decisions/0003-typescript-monorepo-stack.md) | TypeScript monorepo — pnpm, Turborepo, NestJS, Next.js | Accepted |
| [0004](decisions/0004-postgresql-system-of-record.md) | PostgreSQL system of record; pgvector in the same DB | Accepted |
| [0005](decisions/0005-bullmq-for-mvp-temporal-deferred.md) | BullMQ dispatch, PostgreSQL-durable state; Temporal deferred | Accepted |
| [0006](decisions/0006-transactional-outbox.md) | Transactional outbox; at-least-once; idempotent consumers | Accepted |
| [0007](decisions/0007-tenant-isolation-rls.md) | Tenant isolation: tenant_id + composite FKs + RLS | Accepted |
| [0008](decisions/0008-central-policy-engine.md) | Central deterministic policy engine + Tool Gateway | Accepted |
| [0009](decisions/0009-self-hosted-agent-loop-on-claude-api.md) | Self-hosted agent loop on the Claude Messages API | Accepted |
| [0010](decisions/0010-docker-first-single-host-first.md) | Docker-first; single-host Compose for first production | Accepted |
| [0011](decisions/0011-drizzle-orm-sql-migrations.md) | Drizzle ORM + reviewed SQL migrations | Accepted (reversible until GP-1.06) |
| [0012](decisions/0012-zod-schema-language.md) | Zod as single schema language | Accepted |
| [0013](decisions/0013-testing-frameworks.md) | Vitest, Supertest, Playwright, eval harness | Accepted (reversible until GP-1.05) |
| [0014](decisions/0014-observability-stack.md) | OpenTelemetry + pino; PostgreSQL-backed agent monitoring first | Accepted |
| [0015](decisions/0015-isolated-web-inspector.md) | Isolated web-inspector for untrusted web content | Accepted (Phase 2) |
| [0016](decisions/0016-first-party-session-authentication.md) | First-party server-side session authentication | Accepted (resolves OD-001) |
| [0017](decisions/0017-toolchain-versions.md) | Toolchain versions: Node 26 LTS, pnpm 12, TypeScript 6.0 | Accepted |
| [0018](decisions/0018-user-scoped-rls-for-identity.md) | User-scoped read policies for identity lookups | Accepted |
| [0019](decisions/0019-separate-worker-database-role.md) | Separate least-privilege database role for workers | Accepted |
| [0020](decisions/0020-system-role-for-cross-tenant-discovery.md) | Discovery role for work that spans tenants | Accepted |
| [0021](decisions/0021-evidence-first-growth-pipeline.md) | The MVP is the growth pipeline, built evidence first | Accepted |
| [0022](decisions/0022-platform-seams-for-business-agents.md) | Platform seams for business agents: new chains, growable vocabulary, domain writes | Accepted |

## Open decisions (owner input required)

Each has a recommendation; the owner may accept it as-is. "Needed by" is the first task blocked.

| ID | Decision | Options | Recommendation | Needed by |
|---|---|---|---|---|
| OD-002 | Business discovery & web search providers | Google Places (New) · OSM-based · Foursquare · Brave Search · Tavily/Exa · Claude server web search | Verify terms/pricing for 2–3 candidates in GP-2.02; prefer a provider whose terms **allow storing results** in our CRM; start with one search + one places-type provider behind ports | GP-2.02 |
| OD-003 | Email sending & sending-domain strategy | Gmail API (operator mailbox) · SES/Postmark-type provider · dedicated outreach provider | For customer zero: **operator's Google Workspace mailbox on a separate outreach domain** with SPF/DKIM/DMARC and warm-up; revisit for SaaS | GP-3.0x |
| OD-004 | Production database & hosting | RDS PostgreSQL · containerised Postgres on host | **RDS** (managed backups/PITR) + single EC2 Compose host | First deploy (Phase 6, or earlier if owner wants hosted MVP) |
| OD-005 | Budgets | Monthly LLM + provider budget; default per-run budget | Owner to set; suggested start: small monthly cap with per-run $10 default until measured | GP-2.12 (real runs) |
| OD-006 | Redis distribution | Redis 7.4 (source-available license) · Valkey (BSD, Linux Foundation) | Keep Redis 7.4 in dev (self-hosting for own SaaS is permitted under its license — verify); evaluate **Valkey** before production since BullMQ supports it | Before first deploy |
| OD-007 | Legal review of outreach compliance rules (US, UK, EU/EEA, AU, IN) | Self-research · lawyer review per market | Lawyer review of the policy rule set before the first real send; start with markets where B2B outreach rules are clearest (US, UK corporate, AU with inferred consent) | GP-3.0x (first send) |
| OD-008 | Data residency / AWS region | Single region (e.g. eu-west-2/eu-west-1/ap-south-1/us-east-1) · per-region later | Single region near the operator's main markets; document sub-processors (Anthropic, providers); per-region for SaaS if EU/India customers require | First deploy |
| OD-009 | Website audit engine | PageSpeed Insights API · self-hosted Lighthouse in web-inspector · both | **PSI API for performance metrics + web-inspector for content/UX/conversion signals**; self-hosted Lighthouse later if quotas bind | GP-2.03 |
| OD-010 | SaaS pricing and billing model | Seat · usage · hybrid | Defer; collect cost-per-outcome data first | Phase 6 |
| OD-011 | L2 campaign authorisation defaults | Daily send caps, schedule windows, approval expiry | Conservative: ≤ 20 sends/day/mailbox initially, business hours in recipient timezone, approvals expire in 7 days | Phase 3 |
| OD-012 | Embeddings provider | Voyage AI · OpenAI-compatible embedding APIs · self-hosted model | Defer until semantic retrieval is needed (Phase 5); evaluate cost/quality then | Phase 5 |
| OD-013 | Retention periods | Defaults in AGENT_MEMORY.md §2 | Confirm with legal review (OD-007) before storing real personal data at scale | Before production |
| OD-014 | Production trace backend | AWS X-Ray (ADOT) · hosted OTLP vendor · self-hosted Jaeger | **X-Ray via ADOT** for AWS-native simplicity; OTLP keeps it swappable | First deploy |

## Resolved decisions

| ID | Decision | Outcome | Date | Record |
|---|---|---|---|---|
| OD-001 | Authentication approach | First-party server-side sessions (argon2id, opaque hashed tokens, CSRF, rate limits); OIDC SSO later | 2026-11-28 | [ADR-0016](decisions/0016-first-party-session-authentication.md) |
| D1, D4, D8 | Order and MVP | The MVP is the growth pipeline, evidence first on imported data; automated discovery follows DI-4 | 2026-11-30 | [ADR-0021](decisions/0021-evidence-first-growth-pipeline.md) |
| D2 | New agents? | No: the documented agents are extended | 2026-11-30 | [ADR-0021](decisions/0021-evidence-first-growth-pipeline.md) |
| D3 | First channel | Manual import, then fake and Mailpit adapters; a real provider with OD-003 | 2026-11-30 | [GROWTH_PIPELINE_PLAN.md](GROWTH_PIPELINE_PLAN.md) §7 |
| D5 | Autopilot at first | Off by default; every message approved | 2026-11-30 | [GROWTH_PIPELINE_PLAN.md](GROWTH_PIPELINE_PLAN.md) §7 |
| D6 | Live model trials | Not before DI-1 passes with fakes and SR-18 and SR-29 are closed; OD-005 stays open | 2026-11-30 | [GROWTH_PIPELINE_PLAN.md](GROWTH_PIPELINE_PLAN.md) §7 |
| D7 | Real conversations | Synthetic data until retention and deletion are decided (OD-013) | 2026-11-30 | [ADR-0021](decisions/0021-evidence-first-growth-pipeline.md) |
