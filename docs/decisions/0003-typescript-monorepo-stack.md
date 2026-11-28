# ADR-0003: TypeScript monorepo — pnpm, Turborepo, NestJS, Next.js

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
The preferred stack is Next.js/React/Tailwind, NestJS, TypeScript agent workers. Contracts (events,
API DTOs, agent I/O) must be shared without drift.

## Decision
- TypeScript `strict` everywhere; Node.js current LTS (exact version pinned in Dockerfiles, GP-1.02).
- **pnpm workspaces** (strict, content-addressed store; `packageManager` field pins pnpm via corepack).
- **Turborepo** for task orchestration and caching (`lint`, `typecheck`, `test`, `build`).
- **NestJS** for the API (DI, modules, guards, interceptors) — REST only initially.
- **Next.js (App Router) + React + Tailwind CSS** for the operator UI.
- Agent runtime and scheduler are plain Node processes using the same DI-friendly module style
  (NestJS standalone application context is acceptable to reuse providers; decided in GP-1.16).

## Alternatives considered
- npm/yarn workspaces: weaker isolation (phantom dependencies) or less momentum.
- Nx: more powerful but heavier; Turborepo is sufficient.
- Fastify/Express without Nest: less structure for guards/DI that the control plane needs.

## Consequences
+ One language, shared Zod contracts, consistent tooling inside Docker.
− NestJS decorators require SWC/TS metadata configuration in tests (handled in ADR-0013).
