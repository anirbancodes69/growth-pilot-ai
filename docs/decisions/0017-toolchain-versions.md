# ADR-0017: Toolchain versions — Node.js 26 LTS, pnpm 12, TypeScript 6.0

- **Status:** Accepted
- **Date:** 2026-11-28
- **Refines:** [ADR-0003](0003-typescript-monorepo-stack.md) (exact versions and pnpm installation method)

## Context
GP-1.01 pins the toolchain. Versions were verified against Docker Hub and the npm registry on
2026-11-28: Node.js 26 is the Active LTS line; TypeScript 7.0 (the native compiler) is the npm
`latest`; `typescript-eslint` 8.74 declares `typescript >=4.8.4 <6.1.0`; corepack is no longer bundled
with Node.js ≥ 25.

## Decision
| Tool | Version | Notes |
|---|---|---|
| Node.js | 26.13.1 (`node:26.13.1-bookworm-slim`, pinned by digest) | Current LTS; `engines: >=26.13.1 <27` |
| pnpm | 12.23.0 | Installed with `npm install -g` in images (no corepack); `packageManager` field kept in sync |
| TypeScript | **6.0.3** | Latest 6.0.x. **Not 7.x** — typed linting (`typescript-eslint` strict type-checked rules, a project standard) does not support TypeScript ≥ 6.1 yet |
| Turborepo | 2.11.13 | |
| ESLint / typescript-eslint | 10.16.0 / 8.74.0 | Flat config, shared preset in `@growthpilot/config` |
| Prettier | 3.10.1 | Code + JSON only; Markdown/YAML are hand-formatted |
| Vitest / Vite | 5.1.2 / 8.4.0 | Vite is a required peer of Vitest 5 |

All dependency versions are exact (no ranges) except `peerDependencies`.

## Alternatives considered
- **TypeScript 7 without type-aware lint rules:** faster compiler, but loses rules we rely on (`no-floating-promises`, `no-unsafe-*`, `switch-exhaustiveness-check`).
- **TypeScript 7 for `tsc` and 6 for ESLint:** two compilers with potentially different diagnostics — confusing.
- **Node 24 (maintenance LTS):** older; no reason to start a new project on it.

## Consequences
+ Strict, type-aware linting works across the monorepo.
− We are one major TypeScript version behind `latest`.

## Revisit when
`typescript-eslint` supports TypeScript 7 (check on each dependency review), or NestJS/Next.js require a newer TypeScript.
