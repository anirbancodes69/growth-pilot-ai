# ADR-0018: User-scoped read policies for identity lookups

- **Status:** Accepted
- **Date:** 2026-11-29
- **Refines:** [ADR-0007](0007-tenant-isolation-rls.md)

## Context
Row-level security limits each transaction to one tenant. Sign-in, "who am I" and tenant selection
must list a user's memberships **across** tenants before any tenant is selected.

## Decision
Add a second, narrower context: `withUser(db, userId, work)` sets `app.user_id` for one transaction.
Two extra policies, both `FOR SELECT` only, use it:

- `memberships_own_read`: `user_id = app.current_user_id()`
- `tenants_member_read`: tenants in which the current user has a membership

`userId` comes only from a verified session. `users` and `sessions` are global tables without RLS and
are accessed only by the authentication module.

## Alternatives considered
| Option | Why not |
|---|---|
| A role with `BYPASSRLS` for the auth module | One bug exposes every tenant; second connection pool and credential |
| `SECURITY DEFINER` functions | With forced RLS the owner is also restricted, so they would need a bypassing owner |
| No RLS on memberships | A missed `WHERE` would expose every tenant's member list |

## Consequences
+ Identity lookups stay under row-level security; the user context cannot write anything.
− Two contexts to keep apart. Tests assert the user context exposes no other tenant table.
− Any further user-scoped policy needs the same review; the schema guard test only allows read policies.
