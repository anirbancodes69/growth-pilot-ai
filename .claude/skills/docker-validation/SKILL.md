---
name: docker-validation
description: Validate GrowthPilot AI Docker and Compose changes by actually running them — config validation, fresh startup, health, security settings, persistence and the test stack. Use after any change to docker-compose*.yml, Dockerfiles, infrastructure/docker or the Makefile.
---

# Docker validation (GrowthPilot development skill)

Development aid only. Rules: `.claude/rules/docker.md`; design: `docs/DOCKER_ARCHITECTURE.md`.

## Procedure (run commands; report real output)
1. **Static:** `make config` (both Compose files valid). Review for: pinned tags, health checks, 127.0.0.1 port binds, defaults for every variable, no secrets, `cap_drop`/`no-new-privileges`/`init` on app services, non-root `USER` in Dockerfiles, no privileged/docker.sock, Redis `noeviction`.
2. **Image tags exist:** `docker manifest inspect <image:tag>` for any new/changed image.
3. **Startup:** `make up` (uses `--wait`), then `make ps` — every service `healthy`.
4. **Fresh-clone path** (when startup behaviour changed): ensure it works without `.env` (temporarily move `.env` aside if present — ask before touching user files).
5. **Behavioural checks** relevant to the change, e.g.:
   - `make psql` → `SELECT extversion FROM pg_extension WHERE extname='vector';`
   - app containers: `docker compose exec <svc> id -u` ≠ 0; health endpoints respond.
   - Hot reload: edit a file, observe restart in `make logs SERVICE=<svc>`.
   - Graceful stop: `docker compose stop <svc>` exits within grace period.
6. **Persistence:** data survives `make down && make up` (never use `down -v` without consent).
7. **Test stack:** `make test-infra-up` → healthy → `make test-infra-down` (and `make test` once it exists).
8. Do not leave the user's environment broken: restore the previous running state you found.

## Output
A checklist of each step with PASS/FAIL and the command used. Mark anything not executed as NOT RUN — never as passing.
