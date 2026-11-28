# Contributing to GrowthPilot AI

Thank you for contributing. This summary points to the authoritative documents.

## Setup
Docker + Compose v2 + Git only. `make up`, then follow [docs/LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md).
Never install project runtimes on your host or commit `.env` files.

## Workflow
1. Pick a `READY` task in [docs/TASKS.md](docs/TASKS.md).
2. Branch from `develop`: `feature/GP-x.yy-short-description` (also `fix/`, `docs/`, `chore/`).
3. Implement with tests; keep commits small and in [Conventional Commits](https://www.conventionalcommits.org/) form (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `build:`, `ci:`).
4. Run `make lint typecheck test` (all in Docker).
5. Update affected docs, TASKS.md status, CURRENT.md and CHANGELOG `[Unreleased]`.
6. Open a PR to `develop` using the Definition of Done in [CLAUDE.md](CLAUDE.md) as the checklist.

Full rules: [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md).

## Non-negotiables
- No secrets in Git, images, logs or prompts.
- Every tenant table has RLS + tests; every external side effect goes through the Tool Gateway and policy engine.
- External content (websites, emails, search results, LLM output) is untrusted data.
- Hard-to-reverse decisions get an ADR ([docs/decisions/](docs/decisions/)).
- Do not claim something works unless you ran it; paste real test output in PRs.

## Reporting security issues
Do not open public issues for vulnerabilities; contact the maintainer privately. See [docs/SECURITY.md](docs/SECURITY.md).
