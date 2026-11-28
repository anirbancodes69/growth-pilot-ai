# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · Versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Added
- Phase 0 foundation: product definition, PRD, product and development roadmaps.
- Architecture documentation: system, production agents, lifecycle, orchestration, memory, event
  contracts, database design, API design, integrations, autonomy policy, security, container security,
  observability, testing strategy, cost model, deployment, local development.
- Specifications for the eight production agents.
- Architecture Decision Records 0001–0015 and open-decision log.
- Engineering backlog (Phase 1 detailed, Phase 2 tasks, Phases 3–6 epics), current state and project status.
- Runbooks: local troubleshooting, stuck/dead-lettered tasks, cost spike, provider outage, security incident, backup/restore.
- Docker development environment (PostgreSQL 17 + pgvector 0.8.1, Redis 7.4.6, Mailpit 1.27) and isolated test environment; Makefile command interface.
- Repository hygiene: `.gitignore`, `.gitattributes`, `.editorconfig`, `.dockerignore`, `.env.example`.
- Claude Code development configuration: `CLAUDE.md`, scoped rules, development skills, development subagents.
