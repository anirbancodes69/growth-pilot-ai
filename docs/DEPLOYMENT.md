# GrowthPilot AI — Deployment Strategy

**Doc version:** 0.1.1 · **Last reviewed:** 2026-11-30 · **Status:** production Compose draft IMPLEMENTED (GP-1.24); nothing deployed · **Authoritative for:** environments, production topology, release process, backups/DR

Related: [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) · [CONTAINER_SECURITY.md](CONTAINER_SECURITY.md) · [OBSERVABILITY.md](OBSERVABILITY.md) · [COST_MODEL.md](COST_MODEL.md) · [ADR-0010](decisions/0010-docker-first-single-host-first.md) · [runbooks/backup-and-restore.md](runbooks/backup-and-restore.md)

## 1. Environments

| Env | Purpose | Where | Data |
|---|---|---|---|
| `local` | Development | Developer machine, `docker-compose.yml` | Fake/dev data |
| `test` | Automated tests | CI runner + local, `docker-compose.test.yml` | Ephemeral |
| `staging` | Pre-production verification (Phase 6; optional earlier) | Same topology as prod, smaller | Synthetic |
| `production` | Customer zero, later SaaS | AWS | Real |

## 2. First production release: single-host Docker Compose (recommended)

**Topology:** one EC2 instance (ARM/Graviton for cost, size chosen from measured load) in a private
subnet behind an ALB or with Caddy terminating TLS on a public instance; `docker-compose.prod.yml`
runs `proxy`, `web`, `api`, `agent-runtime`, `scheduler`, `redis` and, from Phase 2,
`web-inspector`. The draft file, its settings and a local trial are described in
[DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) §6.

**Database:** prefer **Amazon RDS for PostgreSQL** (pgvector is supported on RDS — verify version at
deploy time) over a containerised Postgres in production: managed backups, point-in-time recovery,
patching, and storage durability are exactly the operational work a solo operator should not own.
Containerised Postgres on the host remains the fallback for the lowest cost (OD-004).

**Why not ECS/Kubernetes first:** single tenant, low load, one operator. ECS adds task definitions,
service networking, ALB target groups and IAM wiring; Kubernetes adds far more. Compose on one host
is reproducible from the same images and is a short step to ECS later.

| Move to ECS (Fargate or EC2) when any of | Kubernetes only if |
|---|---|
| Need zero-downtime deploys / HA across AZs | Multiple teams/services needing its ecosystem, or a customer mandates it |
| Worker pools need independent autoscaling | — |
| Paying tenants with an uptime SLA | — |
| Host resource contention despite vertical scaling | — |

## 3. Release process

1. Merge `develop` → `main` via reviewed release PR; tag `vX.Y.Z` (SemVer); CHANGELOG updated.
2. CI builds images once per commit (multi-arch where needed), scans them, pushes to ECR tagged with git SHA and version.
3. Deploy: SSM Run Command (or GitHub Actions with OIDC → SSM) on the host: pull images by SHA →
   run `migrate` one-off → `docker compose -f docker-compose.prod.yml up -d` → health check.
4. Migrations are backward compatible (expand/contract), so rollback = redeploy previous SHA.
5. Post-deploy smoke test (health endpoints + diagnostic agent task).

## 4. Configuration & secrets

Environment-specific config in SSM Parameter Store; secrets in Secrets Manager; fetched at deploy
time into root-owned files mounted as Docker secrets (or env for non-secret config). IAM instance
role grants least-privilege access to exactly those parameters and the ECR repo.

**Settings the production file requires:** `IMAGE_TAG`, `SITE_ADDRESS`, `PUBLIC_ORIGIN`,
`LLM_PROVIDER`, and `SECRETS_DIR` holding one file each: `database_url`, `database_worker_url`,
`database_system_url`, `database_owner_url`, `database_admin_url`, `database_readonly_url`,
`redis_url`, `redis_password`, `anthropic_api_key` (may be empty) and, with the `database` profile,
`postgres_password`. The files must be readable by the container users (mode `0444` in a directory
only the deploying user can open). Set `PROXY_BIND=0.0.0.0` to accept outside connections.

**First account.** Registration is closed. Start once with `REGISTRATION_ENABLED=true`, create the
owner, then remove the setting and restart the API. Do this before the host is reachable by others,
or restrict access meanwhile.

**Diagnostic agent.** Off in production. For a post-deploy check, set
`DIAGNOSTIC_AGENTS_ENABLED=true` for as long as the check takes.

**Pipeline imports.** Off in production (`PIPELINE_IMPORT_ENABLED`). Do not enable them for real
people's data until retention and deletion are decided and built (OD-013, SR-37).

**HSTS.** Browsers keep the policy for `HSTS_MAX_AGE` (default one year, without subdomains). Start
a new domain with a short value until HTTPS is known to work.

**Before any deployment:** move `postgres` and `redis` to image versions without known fixable
vulnerabilities (SR-31). Connections inside the backend network are unencrypted; a managed database
needs TLS settings in its connection URLs, to be verified with the provider (SR-33).

**Before real model use:** set a tenant monthly budget (`PATCH /tenants/current`) and a spending
limit at the provider.

## 5. Networking

Security group: 443 (and 80 → redirect) from the internet to the proxy/ALB only; no SSH (SSM);
RDS in private subnets reachable only from the app host security group; Redis never published;
egress allowed (agent-runtime/web-inspector need the internet) — egress filtering for
`web-inspector` via a dedicated network policy/proxy is a Phase 6 hardening item.

## 6. Backups & disaster recovery

| Item | Approach | Target |
|---|---|---|
| PostgreSQL | RDS automated backups + PITR (retention 7–35 days), plus weekly logical dump to S3 (encrypted, separate account/region later) | RPO ≤ 15 min (PITR), RTO ≤ 4 h (customer zero) |
| Redis | Not backed up (reconstructible from PostgreSQL by the reconciler) | — |
| Config/secrets | Parameter Store / Secrets Manager (versioned) | — |
| Restore drills | Quarterly restore to a scratch instance, documented in runbook | Pass/fail recorded in PROJECT_STATUS.md |

## 7. Centralised logs

Containers log JSON to stdout → `awslogs` driver → CloudWatch Logs (retention 30–90 days),
with trace IDs for correlation. See [OBSERVABILITY.md](OBSERVABILITY.md).

## 8. Cost

Infrastructure cost estimates are in [COST_MODEL.md](COST_MODEL.md) §3 (estimates, not verified prices).
