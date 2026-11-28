# GrowthPilot AI

An autonomous multi-agent business development and customer acquisition platform.

GrowthPilot's production agents discover market opportunities, find and research prospects, audit
their websites, qualify leads with evidence, run outreach under policy, manage replies, draft
proposals and analyse what works. Agents run independently and are governed by a central control plane
(registry, tasks, policy engine, budgets, approvals), with every execution observable and auditable.

> **Status: Phase 0 (Foundation) complete.** The repository contains the product and architecture
> documentation, engineering standards and a verified Docker infrastructure environment. No
> application code exists yet. See [docs/CURRENT.md](docs/CURRENT.md).

## Quick start

Requires only Docker (with Compose v2) and Git.

```sh
git clone https://github.com/anirbancodes69/growth-pilot-ai.git
cd growth-pilot-ai
docker compose up --build -d     # or: make up
make ps                          # postgres (pgvector), redis, mailpit → healthy
```

Today this starts the infrastructure services (PostgreSQL 17 + pgvector, Redis, Mailpit). Application
services are added in Phase 1. Details: [docs/LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md).

## Production agents

| Agent | Purpose | Phase |
|---|---|---|
| Prospecting | Discover potential customers from permitted sources | 2 (MVP) |
| Website Audit | Evidence-backed digital improvement opportunities | 2 (MVP) |
| Lead Qualification | Transparent, evidence-linked lead scoring | 2 (MVP) |
| Outreach | Personalised campaigns within permissions | 3 |
| Engagement | Reply classification, responses, escalation | 3 |
| Proposal | Proposals and statements of work | 4 |
| Growth Analyst | Analytics and strategy recommendations | 4 |
| Market Intelligence | Segment and opportunity discovery | 5 |

These are application components in `packages/agents/` (from Phase 2) — not Claude Code subagents.

## Stack

TypeScript monorepo (pnpm + Turborepo) · Next.js + Tailwind · NestJS (REST) · TypeScript agent
workers on the Claude API · PostgreSQL 17 + pgvector · Redis + BullMQ · OpenTelemetry · Docker /
Compose · AWS. Rationale: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DECISIONS.md](docs/DECISIONS.md).

## Documentation

Start at the [documentation index](docs/README.md). Key documents: [Product](docs/PRODUCT.md) ·
[PRD](docs/PRD.md) · [Architecture](docs/ARCHITECTURE.md) · [Agents](docs/AGENT_ARCHITECTURE.md) ·
[Security](docs/SECURITY.md) · [Roadmap](docs/DEVELOPMENT_ROADMAP.md) · [Tasks](docs/TASKS.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CLAUDE.md](CLAUDE.md).
