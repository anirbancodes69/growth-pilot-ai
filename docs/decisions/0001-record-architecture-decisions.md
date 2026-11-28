# ADR-0001: Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-11-28
- **Deciders:** Founder / Engineering Lead

## Context
GrowthPilot is built incrementally by a solo operator assisted by Claude Code. Decisions must
survive context loss between sessions and remain reviewable when the team grows.

## Decision
Use lightweight ADRs (this format) in `docs/decisions/NNNN-kebab-title.md`, indexed in
[../DECISIONS.md](../DECISIONS.md). An ADR is required for decisions that are costly to reverse:
technology choices, data model principles, security boundaries, external contracts, deployment model.
ADRs are immutable once accepted; changes are made by a new ADR that **supersedes** the old one
(status updated to `Superseded by ADR-XXXX`).

Statuses: `Proposed`, `Accepted`, `Superseded`, `Deprecated`, `Rejected`.

Template sections: Context · Decision · Alternatives considered · Consequences · Revisit when.

## Consequences
+ Rationale is preserved; Claude Code sessions can load decisions instead of re-deriving them.
− Small overhead per significant decision.
