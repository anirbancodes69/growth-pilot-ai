# GrowthPilot AI

An autonomous multi-agent business development and customer acquisition platform.

GrowthPilot's production agents discover market opportunities, find and research prospects, audit
their websites, qualify leads with evidence, run outreach under policy, manage replies, draft
proposals and analyse what works. Agents run independently and are governed by a central control plane
(registry, tasks, policy engine, budgets, approvals), with every execution observable and auditable.

> **Status: core platform complete (Phase 1); growth pipeline in progress (Phase 2).** The platform
> runs agent tasks end to end with sign-in, tenants, policy-checked tools, approvals, budgets,
> events, recovery and an operator console. Campaigns, prospects and conversations can be imported
> through the API, opt-outs are recorded, an agent extracts exact quotes from replies (tested with a
> fake model; without a configured model that work waits), and a person reviews them in the console. Nothing can send a message, and
> nothing is deployed. See [docs/CURRENT.md](docs/CURRENT.md).

## Quick start

Requires only Docker (with Compose v2) and Git.

```sh
git clone https://github.com/anirbancodes69/growth-pilot-ai.git
cd growth-pilot-ai
docker compose up --build -d     # or: make up
make ps                          # all services healthy (deps and migrate exit 0)
```

Then open http://127.0.0.1:3000 (operator console) or http://127.0.0.1:3001/health/ready (API). Run `make test`,
`make lint` and `make typecheck` — all inside Docker. `make seed` creates a local development login. Details: [docs/LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md).

## Production agents

| Agent | Purpose | Phase |
|---|---|---|
| Prospecting | Discover potential customers from permitted sources | 2, after the MVP |
| Website Audit | Evidence-backed digital improvement opportunities | 2, after the MVP |
| Lead Qualification | Transparent, evidence-linked lead scoring | 2, after the MVP |
| Outreach | Personalised campaigns within permissions | 2 (MVP) |
| Engagement | Evidence from replies, classification, responses, escalation | 2 (MVP) |
| Proposal | Proposals and statements of work | 4 |
| Growth Analyst | Analytics and strategy recommendations | 2 (MVP), 4 |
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
