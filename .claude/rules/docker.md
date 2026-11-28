---
paths:
  - "docker-compose*.yml"
  - "infrastructure/docker/**"
  - "**/Dockerfile"
  - "Makefile"
  - ".dockerignore"
---

# Docker rules

Authoritative: `docs/DOCKER_ARCHITECTURE.md`, `docs/CONTAINER_SECURITY.md`.

- Pin every image to an exact version (digests in production files). Check the tag exists before using it.
- Multi-stage Dockerfiles: `base → deps → dev → build → runtime`; runtime stage has no dev dependencies or compilers, runs as non-root (`USER node`), defines `HEALTHCHECK`, `STOPSIGNAL SIGTERM`.
- Compose services: health checks, `depends_on` with `condition: service_healthy` (or `service_completed_successfully` for `migrate`), `init: true`, `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]` for app services.
- Dev host ports bind to `127.0.0.1`. Every env var has a safe local default so `docker compose up --build -d` works without `.env`.
- Never: privileged mode, docker.sock mounts, secrets in images/build args/Compose files, publishing PostgreSQL/Redis in production, deleting volumes in ordinary targets.
- Redis must keep `--maxmemory-policy noeviction` (BullMQ).
- `web-inspector` must never join the `backend` network.
- Makefile targets go through `docker compose`; destructive targets are labelled DESTRUCTIVE and ask for confirmation; unimplemented targets exit non-zero with the task ID.
- After any change: `make config`, then `make up` and `make ps` (and the relevant tests) — run `/docker-validation`. Report what you actually ran.
