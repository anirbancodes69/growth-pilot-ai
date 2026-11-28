# Runbook: Local environment troubleshooting

**Applies to:** `docker-compose.yml` dev environment · **Last reviewed:** 2026-11-28

| Symptom | Diagnosis | Fix |
|---|---|---|
| `make up` hangs at "Waiting" | `make ps`; `make logs SERVICE=<unhealthy>` | Read the service log; most often a port conflict or a corrupt volume |
| `bind: address already in use` on 5432/6379/1025/8025 | Another local Postgres/Redis/Mailpit running: `lsof -nP -iTCP:5432 -sTCP:LISTEN` | Stop the other service, or set `POSTGRES_HOST_PORT=5433` (etc.) in `.env` |
| `psql: password authentication failed` from the host | Credentials differ from the volume's initial values (POSTGRES_* only apply on first init) | Use the credentials the volume was created with, or reset with `make clean` (**deletes local data**) |
| Init SQL (extensions) didn't run | Init scripts run only on an empty volume | `make clean` then `make up`, or run `CREATE EXTENSION` manually via `make psql` |
| Redis errors about memory / evictions | Check `make redis-cli` → `CONFIG GET maxmemory-policy` must be `noeviction` | Do not change the Compose command; recreate container with `make down && make up` |
| Docker Desktop disk full | `docker system df` | `docker image prune`; avoid `docker volume prune` unless you intend to delete data |
| Containers fine but host can't connect | Ports bind to `127.0.0.1` only — connect via `127.0.0.1`, not LAN IP | — |
| Slow file watching (Phase 1+) on macOS | Bind-mount performance | Ensure `node_modules` is a named volume; enable polling env (`CHOKIDAR_USEPOLLING=true`) only if needed |

Escalate: if a fresh clone with no `.env` fails `docker compose up --build -d`, that is a bug —
open a `fix/` task; NFR-OPS-1 must always hold.
