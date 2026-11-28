# GrowthPilot AI — Git Workflow

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Authoritative for:** branches, commits, PRs, releases, versioning

Summary for contributors: [../CONTRIBUTING.md](../CONTRIBUTING.md).

## 1. Branches

| Branch | Purpose | Rules |
|---|---|---|
| `main` | Stable, reviewed releases | Protected; only release/hotfix merges via PR; tagged `vX.Y.Z`. (The Phase 0 bootstrap commits were made directly on `main` because the repository had no history.) |
| `develop` | Integration branch | Protected; feature/fix/docs/chore PRs merge here after review and green CI |
| `feature/<ticket>-<description>` | New functionality | e.g. `feature/GP-1.13-agent-registry`; branch from `develop` |
| `fix/<ticket>-<description>` | Bug fixes | from `develop` (or `main` for hotfix, then merged back to both) |
| `docs/<description>` | Documentation-only | from `develop` |
| `chore/<description>` | Tooling/maintenance | from `develop` |

No direct feature development on `main`. Never rewrite published history; never force-push shared branches.

## 2. Commits — Conventional Commits

`<type>(<optional scope>): <imperative summary ≤ 72 chars>`

Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `build`, `ci`, `perf`. Scope = package or
area (`api`, `runtime`, `policy`, `db`, `docker`, `agents/prospecting`). Body explains *why*; footer
references the task (`Refs: GP-1.13`) and `BREAKING CHANGE:` when applicable.

Examples:
```
docs: establish GrowthPilot product foundation
chore(docker): initialize Docker development environment
feat(registry): implement agent registry
feat(runtime): add persistent agent execution runtime
```

Rules: small logical commits; each commit builds; no secrets, generated files (`dist`, `.next`,
coverage) or local env files (enforced by `.gitignore` + gitleaks in CI); dependency upgrades are
separate, reviewed commits.

## 3. Pull requests

- Title in Conventional Commit form; description: task ID, what/why, tests run (actual output),
  docs updated, risks, screenshots for UI.
- Checklist = Definition of Done in [../CLAUDE.md](../CLAUDE.md).
- Required: CI green (lint, typecheck, tests in Docker, gitleaks); self-review via `/code-review-checklist`;
  `/security-review-checklist` for security-relevant changes.
- Merge strategy: squash for single-purpose branches; rebase-merge when commits are individually meaningful.

## 4. Releases & versioning

- SemVer. Pre-1.0: `0.MINOR.PATCH` — minor for each phase milestone (`v0.1.0` = MVP).
- Release PR `develop → main`: CHANGELOG `[Unreleased]` → `[x.y.z] - date`; tag on `main`.
- Hotfix: `fix/…` from `main` → PR to `main` → tag → merge `main` back into `develop`.

## 5. Phase completion

At the end of each phase: clean working tree, TASKS/CURRENT/PROJECT_STATUS updated, CHANGELOG updated, tag if released.
