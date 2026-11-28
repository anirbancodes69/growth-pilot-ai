---
name: docs-update
description: Update GrowthPilot AI documentation after a change — authoritative docs, TASKS.md status, CURRENT.md, PROJECT_STATUS.md, CHANGELOG, ADRs — and check for contradictions. Use at the end of every task and whenever behaviour or decisions change.
---

# Documentation update (GrowthPilot development skill)

Development aid only. Rules: `.claude/rules/documentation.md`; authority map: `docs/README.md`.

## Procedure
1. From the diff, list changed behaviours, contracts, tables, events, endpoints, services, commands, decisions.
2. Map each to its authoritative document and update it (bump doc version + Last reviewed).
3. Search for other mentions (`grep -rn "<term>" docs CLAUDE.md README.md .claude`) and fix contradictions or replace duplication with links.
4. Update `docs/TASKS.md` status (only place statuses change), `docs/CURRENT.md` (state, next task, blockers), `docs/PROJECT_STATUS.md` (milestones; risk/debt registers if affected), `CHANGELOG.md` `[Unreleased]`.
5. New hard-to-reverse decision → new ADR in `docs/decisions/` + index line in `docs/DECISIONS.md`; resolved open decision → move from open list with outcome.
6. Verify labels: DOCUMENTED vs IMPLEMENTED vs VERIFIED; only claim VERIFIED for things actually executed (name the command/test).
7. Check relative links resolve (`ls` the targets).

## Output
List of files updated with one line each on what changed, and any contradictions found but not resolved (with reason).
