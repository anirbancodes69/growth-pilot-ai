# Runbook: Backup and restore

**Last reviewed:** 2026-11-28 · Background: [../DEPLOYMENT.md](../DEPLOYMENT.md) §6

## Local (dev) — works today

Backup (logical dump to a file in the current directory, which is git-ignored by `*.dump`):
```sh
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > growthpilot-$(date +%Y%m%d).dump
```
Restore into the running dev database (**overwrites objects that exist in the dump**):
```sh
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < growthpilot-YYYYMMDD.dump
```
Redis is not backed up: the reconciler rebuilds queues from PostgreSQL (Phase 1+).

## Production (design — Phase 6 / first deploy)

- RDS automated backups + point-in-time recovery; weekly encrypted logical dump to S3.
- **Restore drill (quarterly):** restore PITR to a new instance → run migrations check → run read-only smoke queries (row counts per table, latest event timestamp) → point a staging stack at it → record duration (RTO) and data loss window (RPO) in PROJECT_STATUS.
- **Real restore:** stop agent-runtime and scheduler (prevent writes) → restore to new instance → switch DATABASE_URL secret → run `migrate` (no-op expected) → start services → reconciler re-enqueues queued tasks → verify dashboard.
