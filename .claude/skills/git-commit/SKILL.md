---
name: git-commit
description: Prepare safe, small Conventional Commits for GrowthPilot AI — check branch, staged content, secrets and generated files, then group changes into logical commits. Use when the user asks to commit.
---

# Git commit preparation (GrowthPilot development skill)

Development aid only. Authoritative: `docs/GIT_WORKFLOW.md`. Commit only when the user asked for it.

## Procedure
1. `git status`, `git branch --show-current`, `git log --oneline -5`. If on `main` or `develop` with feature work, stop and propose a `feature/GP-x.yy-…` branch (Phase 0 bootstrap on an empty repo was the only exception).
2. Review the full diff (`git diff`, `git diff --staged`). Read new files completely.
3. Safety checks — abort and report if any fail:
   - No secrets: scan the diff for keys/tokens/passwords/private keys (patterns like `sk-`, `AKIA`, `-----BEGIN`, `password=`, `.env` files). Run gitleaks if available.
   - No generated or local files: `node_modules`, `dist`, `.next`, `coverage`, `.turbo`, `.env*` (except `.env.example`), `*.log`, `.claude/settings.local.json`.
   - No unrelated changes mixed in; dependency upgrades separate.
4. Group into small logical commits; stage explicit paths (`git add <paths>`, not `git add -A` blindly).
5. Message: `<type>(<scope>): <imperative summary ≤ 72 chars>`; body = why; footer `Refs: GP-x.yy`; add the attribution trailer required by the session, if any.
6. After committing, verify with `git log --oneline` and `git status` — report the real commit hashes. Never claim a commit you did not verify. Never force-push, amend published commits or rewrite history. Push only if the user asks.
