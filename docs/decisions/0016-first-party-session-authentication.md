# ADR-0016: First-party server-side session authentication

- **Status:** Accepted
- **Date:** 2026-11-28
- **Deciders:** Owner (resolves open decision OD-001)

## Context
GrowthPilot needs user authentication for the MVP (FR-AUTH-1/2) with tenant context resolved per
request for PostgreSQL RLS. Options were first-party sessions, Auth.js, a managed identity provider
(Clerk, Auth0, Cognito) or self-hosted Keycloak.

## Decision
Implement **first-party, server-side session authentication** in the NestJS API (task GP-1.08):

- Email + password, hashed with **argon2id** (OWASP-recommended parameters, recorded in config).
- Opaque random session token (≥ 256 bits) in an `HttpOnly; Secure; SameSite=Lax` cookie; only the
  token hash is stored in the `sessions` table, with idle and absolute expiry and revocation.
- Session rotation on login and privilege change; CSRF double-submit token + Origin check.
- Rate limiting and lockout with backoff on login/registration; audit-log entries for auth events.
- Tenant context = session's active membership, verified against `X-Tenant-Id` (see API_DESIGN).

Details: [../SECURITY.md](../SECURITY.md) §3, [../API_DESIGN.md](../API_DESIGN.md) §1.

## Alternatives considered
| Option | Why not now |
|---|---|
| Managed IdP (Clerk/Auth0/Cognito) | Vendor dependency and cost for a single-tenant MVP; extra integration for RLS tenant context; still a good option for enterprise SSO later |
| Auth.js | Oriented to the Next.js layer; our authority is the NestJS API shared by UI and future clients |
| Keycloak | Another stateful service to run and secure; disproportionate for a solo operator |

## Consequences
+ No external dependency; sessions live next to tenant data; straightforward RLS context.
+ Server-side sessions are revocable immediately (unlike long-lived JWTs).
− We own password security: hashing parameters, reset flow (FR-AUTH-3), lockout, MFA (owners, before tenant #2).

## Revisit when
Enterprise customers require SSO/SAML/OIDC (Phase 6: add OIDC alongside, not replacing, sessions),
or operating our own credential store becomes a compliance burden.
