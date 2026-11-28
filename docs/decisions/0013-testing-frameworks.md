# ADR-0013: Vitest, Supertest and Playwright; custom agent-evaluation harness

- **Status:** Accepted (reversible until GP-1.05 starts)
- **Date:** 2026-11-28

## Context
Requirements allow Jest "or an appropriate TypeScript testing framework". The repo is ESM TypeScript
across Next.js, NestJS and Node workers.

## Decision
- **Vitest** for unit, integration, contract and evaluation tests (NestJS decorator metadata via `unplugin-swc`).
- **Supertest** for HTTP-level API tests against the Nest app.
- **Playwright** for end-to-end UI tests.
- A small custom evaluation harness (on Vitest) for agent eval datasets and graders.

## Alternatives considered
- Jest: mature and Nest's default; slower with TS/ESM transforms. Vitest's Jest-compatible API keeps switching cost low.
- Cypress: Playwright has better multi-browser support and runs well headless in Docker.

## Consequences
+ Fast feedback, native TS/ESM, one runner for most levels.
− Nest + Vitest needs SWC config (documented in GP-1.05).
