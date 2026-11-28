# ADR-0010: Docker-first everywhere; single-host Compose for the first production release

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Docker-first development is mandatory. The host must need only Docker, Compose v2, Git, an editor
and Claude Code. First production users: customer zero only.

## Decision
- All application components, workers and infrastructure run in containers in every environment;
  the Makefile wraps Docker Compose for all developer operations.
- Three Compose configurations: `docker-compose.yml` (dev), `docker-compose.test.yml` (isolated
  test), `docker-compose.prod.yml` (created when deployable images exist, GP-1.24).
- First production: single EC2 host running Compose, images from ECR, PostgreSQL preferably on RDS (OD-004).
- Move to ECS when HA, independent autoscaling or SLAs are required ([../DEPLOYMENT.md](../DEPLOYMENT.md) §2).

## Alternatives considered
- ECS from day one: more AWS wiring than value for a single tenant.
- Kubernetes: unjustified operational burden.
- Local Node toolchains on host: violates the requirement and causes drift.

## Consequences
+ Reproducible environments; same images dev→prod (different targets).
− File-watching performance in bind mounts on macOS needs care (polling fallbacks documented in GP-1.02).
