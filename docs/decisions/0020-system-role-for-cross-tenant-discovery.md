# ADR-0020: A discovery role for work that spans tenants

- **Status:** Accepted
- **Date:** 2026-11-30
- **Refines:** [ADR-0007](0007-tenant-isolation-rls.md), [ADR-0019](0019-separate-worker-database-role.md)

## Context
The outbox relay (and later the scheduler's other jobs) must find due work without knowing which
tenant it belongs to. Row-level security is **forced**, so it also applies to the table owner and to
`SECURITY DEFINER` functions owned by it. The worker role must stay unable to see across tenants,
because it runs agents that read untrusted content.

## Decision
A fourth application role, `growthpilot_system`, used only by the scheduler:

- **explicit column grants** on identifiers, states and timestamps needed to find work, never
  payloads, inputs, outputs or personal data;
- a permissive policy `TO growthpilot_system` on exactly those tables;
- **no write access** except purging data past its retention period (GP-1.18), limited by policy to
  expired rows;
- no default privileges, no `BYPASSRLS`.

The role only *discovers* `(tenant_id, id)` pairs. All work is then done with the worker role inside
`withTenant`, under the same row-level security as everything else. `testing-catalog.ts`
(`SYSTEM_ACCESS`) lists every table it may touch; tests fail on any other grant or policy.

## Alternatives considered
| Option | Why not |
|---|---|
| `BYPASSRLS` role or superuser for the scheduler | Removes tenant isolation for a long-running process; the bootstrap step refuses such roles |
| A permissive cross-tenant policy for the worker role | The agent runtime would see every tenant |
| A session flag that policies honour | Any role that can run SQL could set it |
| Iterating over all tenants | The worker role cannot list tenants, and cost grows with tenants rather than with work |
| Queueing events directly after commit | Reintroduces the dual write the outbox exists to remove (ADR-0006) |

## Consequences
+ Cross-tenant visibility is confined to one process, identifiers and read access.
− One more database credential; the scheduler holds two connections.
− Each new cross-tenant job needs a reviewed grant, policy and catalog entry.
