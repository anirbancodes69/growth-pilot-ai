# GrowthPilot AI — Container Security

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Status:** baseline IMPLEMENTED for application containers (GP-1.24); web-inspector and host rules DOCUMENTED · **Authoritative for:** container hardening rules

Related: [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) · [DEPLOYMENT.md](DEPLOYMENT.md)

## 1. Baseline (every application container)

| Control | Rule | Dev | Prod |
|---|---|:-:|:-:|
| Non-root user | `USER node` (uid 1000) or dedicated uid; never root at runtime | ✓ | ✓ |
| Capabilities | `cap_drop: [ALL]`; add back only with written justification | ✓ | ✓ |
| Privilege escalation | `security_opt: ["no-new-privileges:true"]` | ✓ | ✓ |
| Privileged mode | Forbidden. No exceptions without an ADR | ✓ | ✓ |
| Docker socket | Never mounted into any container | ✓ | ✓ |
| Root filesystem | `read_only: true` + `tmpfs: /tmp` | where tooling allows | ✓ |
| Resource limits | CPU/memory limits; `pids_limit` | optional | ✓ |
| Health checks | Every service | ✓ | ✓ |
| Init | `init: true` (proper signal handling, zombie reaping) | ✓ | ✓ |
| Secrets | Runtime injection only; none in images, build args or Compose files | ✓ | ✓ |
| Base images | Official images pinned to exact version; digests in production; rebuilt regularly for patches | ✓ | ✓ |
| Image contents | Multi-stage; no compilers, package managers' caches, tests or source maps with secrets in runtime stage | — | ✓ |
| Exposure | Only `proxy` publishes ports in prod; dev ports bind to 127.0.0.1 | ✓ | ✓ |

**Enforced.** `make compose-lint` (CI) checks the resolved Compose files against these rules
([`tests/compose/rules.ts`](../tests/compose/rules.ts)). `make prod-smoke` (CI) starts the production
stack and checks the running containers: read-only root, no capabilities, limits, no root process,
only the proxy published, the console unable to reach the data stores, no internet route for the
console, API and scheduler, Redis refusing anonymous clients, and no credential in container
configuration or logs.

Exceptions in development and test: PostgreSQL, Redis and Mailpit keep the image defaults, and
`gitleaks` adds `DAC_READ_SEARCH` to read a checkout only its owner may read.

## 2. Infrastructure services (current, IMPLEMENTED)

- PostgreSQL, Redis and Mailpit use official/maintainer images pinned to exact versions.
- Host ports bound to `127.0.0.1` (not reachable from the LAN).
- PostgreSQL requires SCRAM-SHA-256 for network connections (VERIFIED). The in-container socket uses
  the image default (trust) and is reachable only from inside the container.
- Redis has no password in **dev** (loopback-only, isolated network). In the production file it
  requires a password, taken from a secret file, and publishes no port (GP-1.24).
- Resource limits in the production file are starting values, not measured ones.
- Mailpit exists only in dev/test.

## 3. web-inspector (Phase 2) — highest-risk container

Runs a headless browser against untrusted sites:

- Separate image; Chromium sandbox enabled (requires a custom seccomp profile — use Playwright's
  documented profile; **not** `--no-sandbox` + privileged).
- Networks: `inspector` (internal, to receive jobs from agent-runtime) + `egress`; no route to
  backend services; egress filtered (no private ranges, no metadata endpoint).
- Ephemeral browser context per job; no persistent profile, downloads disabled, job wall-clock
  limit, memory limit, process killed and recycled every N jobs.
- Returns only sanitised text, structured metrics and screenshots (size-capped) — never raw scripts.

## 4. Supply chain

- `pnpm install --frozen-lockfile` in images; lockfile reviewed in PRs; no unreviewed dependency upgrades.
- Dependabot/Renovate PRs grouped and reviewed; `pnpm audit` and image vulnerability scanning
  (Trivy or Docker Scout) in CI; high/critical findings block release unless risk-accepted in PROJECT_STATUS.md.
- gitleaks secret scanning in CI.
- SBOM generation for production images (Phase 6).

## 5. Host (production)

Minimal OS (Amazon Linux 2023 or Ubuntu LTS), automatic security updates, Docker rootless mode
evaluated (trade-offs with networking), SSH disabled in favour of SSM Session Manager, IMDSv2
required with hop limit 1, EBS encryption, CloudWatch agent for host metrics.
