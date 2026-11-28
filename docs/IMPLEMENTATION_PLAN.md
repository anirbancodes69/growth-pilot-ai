# GrowthPilot AI — Implementation Plan (Phase 1)

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Authoritative for:** how Phase 1 is executed step by step

Related: [TASKS.md](TASKS.md) (scope/acceptance per task) · [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) · [../CLAUDE.md](../CLAUDE.md)

## 1. Working method (every task)

1. Confirm the task is `READY` in TASKS.md; create `feature/GP-x.yy-short-name` from `develop`.
2. Plan with the `/implementation-plan` skill: files to touch, tests to write, docs impacted.
3. Write tests alongside code (policy/state-machine logic test-first).
4. Run `make lint typecheck test` (inside Docker) until green.
5. Run `/code-review-checklist` (and the built-in `/code-review`) and, for anything touching auth, tenancy, policy, tools, credentials or
   external input, `/security-review-checklist`; run `/docker-validation` when Docker files change.
6. Update docs listed in the task + TASKS.md status + CURRENT.md; CHANGELOG `[Unreleased]`.
7. Small Conventional Commits (`/git-commit`); PR to `develop`; merge after review.

## 2. Sequence and parallelism

```
Wave A (foundation):   GP-1.01 → GP-1.04 → GP-1.05            GP-1.02, GP-1.03 (after 1.01)
Wave B (data):         GP-1.06 → GP-1.07 → GP-1.11            GP-1.10 (after 1.04)
Wave C (identity):     GP-1.08 (ADR-0016) → GP-1.09
Wave D (control plane):GP-1.12 → GP-1.13 → GP-1.14 → GP-1.15 → GP-1.16 → GP-1.17 → GP-1.18
Wave E (governance):   GP-1.19, GP-1.20, GP-1.21 (after 1.16/1.17)
Wave F (surface):      GP-1.22 → GP-1.23            GP-1.24 any time after 1.02/1.03
```

As a solo developer, work on one task at a time following the critical path; the parallel tracks
show which tasks can be swapped in when blocked (e.g. while a provider decision is pending, continue with
tasks that do not depend on it; GP-1.14+ depend only on the tenant model from GP-1.07, not on the login flow).

## 3. First task in detail — GP-1.01 (COMPLETED 2026-11-29; record kept for reference)

Goal: a pnpm/Turborepo monorepo whose lint and typecheck run entirely in Docker.

Planned files:

| File | Purpose |
|---|---|
| `package.json` | Root scripts (`lint`, `typecheck`, `test`, `build` via turbo), `packageManager: pnpm@<pinned>`, `engines.node` |
| `pnpm-workspace.yaml` | `apps/*`, `services/*`, `packages/*` |
| `turbo.json` | Task pipeline with caching |
| `packages/config/tsconfig.base.json` | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, ES2024, NodeNext (as delivered, the base config lives in `@growthpilot/config`) |
| `eslint.config.mjs`, `.prettierrc` | Flat config; `typescript-eslint` strict; import boundary rules |
| `packages/config/` | Shared tsconfig + eslint presets (real package with one consumer) |
| `packages/shared/` | First real code: `ids.ts` (UUIDv7) with tests — so lint/typecheck have something to check |
| `infrastructure/docker/toolbox/Dockerfile` | Node 26.13.1 LTS (digest-pinned) + pnpm via `npm install -g` (corepack is not bundled in Node ≥ 25); non-root; used by `make lint/typecheck/test-unit` |
| `docker-compose.yml` | `toolbox` service under a `tools` profile (not started by `up`) |
| `Makefile` | `lint`/`typecheck` → `docker compose run --rm toolbox pnpm turbo …` |

Verification: delete `node_modules` volume, run `make lint typecheck` from a clean clone; confirm no
host Node involvement (`which node` irrelevant); commit lockfile.

## 4. Definition of done for Phase 1

See DEVELOPMENT_ROADMAP Phase 1 exit criteria; additionally CURRENT.md and PROJECT_STATUS.md updated,
CHANGELOG `0.1.0-alpha` section prepared, and all Phase 1 tasks `COMPLETED` in TASKS.md.
