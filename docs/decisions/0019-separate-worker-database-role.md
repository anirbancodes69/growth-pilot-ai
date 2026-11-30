# ADR-0019: Separate database role for workers

- **Status:** Accepted
- **Date:** 2026-11-29
- **Refines:** [ADR-0007](0007-tenant-isolation-rls.md) · **Resolves:** security finding SR-01

## Context
`agent-runtime` and `scheduler` used the API's database role, so the processes that execute agents
could read password hashes and sessions, change tasks' instructions and resolve approvals. Agents act
on untrusted content; their process should hold the least privilege that running tasks needs.

## Decision
A role `growthpilot_worker`, still subject to row-level security, with **explicit grants only**:

- nothing on `users`, `sessions`, `memberships` or `idempotency_keys`;
- approvals: read and create unanswered (`PENDING`) requests only, **never update**;
- audit log: append only, never attributed to a person;
- tasks, executions, tool calls and workflow runs: only the columns that record progress;
- tenants and tenant agent settings: read only;
- **no default privileges**, so a new table is inaccessible to workers until a migration grants it.

The two user-scoped read policies of [ADR-0018](0018-user-scoped-rls-for-identity.md) now apply only
to the API and read-only roles. The API keeps `growthpilot_app`.

## Alternatives considered
| Option | Why not |
|---|---|
| Revoke selectively from a copy of the app role | New tables would be granted by default (fails open) |
| Application-level restriction only | A bug or injection in a worker would have full data access |
| A role per agent | Many credentials and pools for one process; tool allow-lists and policy already scope agents |

## Consequences
+ Through the database, a worker cannot read credentials, record an approval decision or write an
  audit entry as a person.
− This does not constrain arbitrary code execution inside the worker, where the policy engine runs.
− Each new table needs an explicit worker grant if workers use it (tests list what they may not do).
− Cross-tenant reads for the scheduler use a separate role ([ADR-0020](0020-system-role-for-cross-tenant-discovery.md)).

**Later changes.** GP-1.17 lets workers add unstarted follow-up tasks of existing tasks (restrictive
insert policy), because event routing and task requests run in the runtime. GP-1.18 lets them expire
an overdue approval (a restrictive update policy still forbids approving or rejecting), move a
schedule on, and create root tasks and workflow runs for schedules (`created_by_kind = 'system'`).
A compromised worker could therefore start new work with a budget of its choosing; tenant budgets
are the backstop.
