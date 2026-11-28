# ADR-0015: Isolated web-inspector service for untrusted web content

- **Status:** Accepted (implemented in Phase 2)
- **Date:** 2026-11-28

## Context
Website Audit and Prospecting fetch arbitrary, attacker-controllable URLs. Risks: SSRF to internal
services/cloud metadata, DNS rebinding, malicious content exploiting a headless browser, resource exhaustion.

## Decision
All fetching/rendering of arbitrary third-party URLs happens in a dedicated `web-inspector`
container that: has no network route to PostgreSQL, Redis or other internal services; validates and
pins resolved IPs (blocking private, loopback, link-local, CGNAT, multicast, metadata ranges, IPv4+IPv6)
on every request and redirect; caps size/time/redirects; runs the browser sandboxed with ephemeral
contexts; returns only sanitised text, metrics and size-capped screenshots. `agent-runtime` talks to it
over an internal network. Platform API calls (Claude, search providers) use the allow-listed HTTP client instead.

## Alternatives considered
- Fetch inside agent-runtime with an SSRF-safe library only: a single bug exposes DB/Redis credentials and network.
- Third-party rendering API only: less control over evidence capture; may still be used for metrics (PSI, OD-009).

## Consequences
+ SSRF/browser compromise blast radius limited to a credential-less container.
− One more service (small), plus a custom seccomp profile for Chromium.
