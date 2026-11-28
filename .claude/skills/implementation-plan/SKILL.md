---
name: implementation-plan
description: Produce a concrete, test-first implementation plan for a GrowthPilot AI engineering task (GP-x.yy) before writing code. Use when starting any task from docs/TASKS.md.
---

# Implementation plan (GrowthPilot development skill)

Development aid only — not a production agent.

## Procedure
1. Load the task from `docs/TASKS.md` (scope, dependencies, acceptance, tests, docs). Confirm all dependencies are `COMPLETED`; if not, stop and report which are missing. Confirm no open decision (`OD-xxx`) blocks it.
2. Read the authoritative docs referenced by the task and the scoped rules in `.claude/rules/` for the paths you will touch.
3. Inspect the current code for existing patterns to reuse (search before creating).
4. Write the plan:
   - **Goal** (one sentence) and **acceptance criteria** copied from TASKS.md.
   - **Files** to create/modify, each with its purpose. No empty placeholder files or folders.
   - **Interfaces/contracts** (types, Zod schemas, events, endpoints, tables) with shapes.
   - **Tests** first: list unit/integration/contract/e2e/eval tests with what each asserts.
   - **Docker impact** (services, Dockerfiles, Compose, Makefile) and how it will be validated.
   - **Security impact** (tenant isolation, policy, untrusted input, secrets).
   - **Docs to update** (authoritative docs, TASKS status, CURRENT, CHANGELOG).
   - **Commit plan**: small Conventional Commits in order.
   - **Risks/unknowns** and how to resolve them.
5. Keep the plan minimal: implement exactly the task scope; note follow-ups as new backlog suggestions instead of expanding scope.

## Output
The plan in the structure above, then wait for confirmation if the plan changes any documented decision.
