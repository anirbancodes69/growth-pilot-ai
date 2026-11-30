# GrowthPilot AI — developer command interface.
# Every target runs through Docker Compose; nothing requires Node, PostgreSQL
# or Redis on the host. See docs/LOCAL_DEVELOPMENT.md.
#

SHELL        := /bin/sh
COMPOSE      := docker compose
COMPOSE_TEST := docker compose -f docker-compose.test.yml
COMPOSE_PROD := docker compose --env-file infrastructure/docker/prod/local.env \
                -f docker-compose.prod.yml --profile database
# On Linux, run toolchain containers as the calling user so bind-mounted files
# stay writable and correctly owned (CI runners are not UID 1000).
ifeq ($(shell uname -s),Linux)
export HOST_UID := $(shell id -u)
export HOST_GID := $(shell id -g)
endif
TOOLBOX      := $(COMPOSE) --profile tools run --rm toolbox
# Every toolbox target first syncs dependencies from the lockfile (fast no-op
# when node_modules is current), so a fresh clone works without a manual step.
PNPM_SYNC    := pnpm install --frozen-lockfile --prefer-offline --reporter=silent
SERVICE      ?= postgres

.DEFAULT_GOAL := help


.PHONY: help
help: ## List available commands
	@awk 'BEGIN {FS = ":.*##"; printf "\nGrowthPilot AI — make targets\n\n"} /^[a-zA-Z_-]+:.*?##/ { printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo ""

# ---------------------------------------------------------------------------
# Lifecycle
# ---------------------------------------------------------------------------
.PHONY: up
up: ## Build (if needed) and start the dev environment, wait until healthy
	$(COMPOSE) up --build -d --wait

.PHONY: observability
observability: ## Start the dev environment with tracing (Jaeger UI: http://127.0.0.1:16686)
	@# A bad configuration would otherwise only show as a restarting container.
	$(COMPOSE) --profile observability run --rm --no-deps otel-collector \
	  validate --config=/etc/otelcol/config.yaml
	OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318 \
	$(COMPOSE) --profile observability up --build -d --wait

.PHONY: down
down: ## Stop and remove containers (KEEPS volumes / data)
	$(COMPOSE) --profile observability down --remove-orphans

.PHONY: build
build: ## Build/pull images for all services (including the toolbox)
	$(COMPOSE) --profile tools build --pull
	$(COMPOSE) pull --ignore-buildable

.PHONY: restart
restart: ## Restart all services (or one: make restart SERVICE=redis)
	@if [ "$(origin SERVICE)" = "command line" ]; then $(COMPOSE) restart $(SERVICE); else $(COMPOSE) restart; fi

.PHONY: logs
logs: ## Follow logs (all services, or: make logs SERVICE=postgres)
	@if [ "$(origin SERVICE)" = "command line" ]; then $(COMPOSE) logs -f --tail=200 $(SERVICE); else $(COMPOSE) logs -f --tail=200; fi

.PHONY: ps
ps: ## Show service status and health
	$(COMPOSE) ps

.PHONY: shell
shell: ## Open a shell in a service container (default postgres; make shell SERVICE=redis)
	$(COMPOSE) exec $(SERVICE) sh

.PHONY: psql
psql: ## Open psql against the dev database
	$(COMPOSE) exec postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

.PHONY: redis-cli
redis-cli: ## Open redis-cli against the dev Redis
	$(COMPOSE) exec redis redis-cli

# ---------------------------------------------------------------------------
# Application (Phase 1)
# ---------------------------------------------------------------------------
.PHONY: migrate
migrate: ## Create roles/extensions and apply pending database migrations
	$(COMPOSE) run --rm --build migrate

.PHONY: db-generate
db-generate: ## Generate a SQL migration from schema changes (NAME=snake_case, review before commit)
	@test -n "$(NAME)" || { echo "usage: make db-generate NAME=add_tenants" >&2; exit 2; }
	$(TOOLBOX) sh -c '$(PNPM_SYNC) && cd packages/db && node_modules/.bin/drizzle-kit generate --name "$(NAME)"'

.PHONY: seed
seed: ## Create a local development owner and tenant (idempotent; development only)
	$(COMPOSE) run --rm --build api node --conditions=development --import @swc-node/register/esm-register src/cli/seed.ts

.PHONY: test
test: ## Unit, integration and contract tests in the isolated test stack
	$(TOOLBOX) sh -c '$(PNPM_SYNC)'
	@rc=0; $(COMPOSE_TEST) --profile runner run --rm --build test-runner || rc=$$?; \
	$(COMPOSE_TEST) --profile runner down --remove-orphans; \
	exit $$rc

.PHONY: test-e2e
test-e2e: ## Browser tests against the production api and web images (offline stack)
	$(TOOLBOX) sh -c '$(PNPM_SYNC)'
	@rc=0; $(COMPOSE_TEST) --profile e2e run --rm --build e2e-runner || rc=$$?; \
	if [ $$rc -ne 0 ]; then $(COMPOSE_TEST) --profile e2e logs --tail=50 api-e2e web-e2e runtime-e2e scheduler-e2e; fi; \
	$(COMPOSE_TEST) --profile e2e --profile runner down --remove-orphans; \
	exit $$rc

.PHONY: test-chaos
test-chaos: ## Kill workers and wipe Redis under the production images; work must survive
	./scripts/chaos-test.sh

.PHONY: secrets-scan
secrets-scan: ## Scan the Git history for secrets (gitleaks)
	$(COMPOSE) --profile tools run --rm gitleaks

.PHONY: contracts-check
BASE ?= origin/develop
contracts-check: ## Fail if published contracts changed incompatibly since BASE (default origin/develop)
	$(TOOLBOX) sh -c '$(PNPM_SYNC) && pnpm --silent --filter @growthpilot/contracts run check:compatibility "$(BASE)"'

.PHONY: scan-images
scan-images: ## Scan the production images for known vulnerabilities and secrets (run `make images` first)
	./scripts/scan-images.sh

.PHONY: ci-lint
ci-lint: ## Lint GitHub Actions workflows (actionlint)
	$(COMPOSE) --profile tools run --rm actionlint


# ---------------------------------------------------------------------------
# Toolchain (runs in the toolbox container — no Node.js on the host)
# ---------------------------------------------------------------------------
.PHONY: install
install: ## Install workspace dependencies from the lockfile (inside Docker)
	$(TOOLBOX) pnpm install --frozen-lockfile

.PHONY: lint
lint: ## ESLint + Prettier check across the repository (inside Docker)
	$(TOOLBOX) sh -c '$(PNPM_SYNC) && pnpm run lint'

.PHONY: format
format: ## Apply Prettier formatting (inside Docker) — rewrites files
	$(TOOLBOX) sh -c '$(PNPM_SYNC) && pnpm run format'

.PHONY: typecheck
typecheck: ## Type-check all workspaces (inside Docker)
	$(TOOLBOX) sh -c '$(PNPM_SYNC) && pnpm run typecheck'

.PHONY: test-unit
test-unit: ## Unit tests only (inside Docker; no database needed)
	$(TOOLBOX) sh -c '$(PNPM_SYNC) && pnpm run test:unit'

.PHONY: tools-shell
tools-shell: ## Open a shell in the toolbox container (pnpm, turbo, node available)
	$(TOOLBOX) sh

# ---------------------------------------------------------------------------
# Production images (built and checked locally and in CI; nothing is deployed)
# ---------------------------------------------------------------------------
NODE_SERVICES := api agent-runtime scheduler

.PHONY: images
images: ## Build the production images
	@set -e; for service in $(NODE_SERVICES); do \
	  docker build -f infrastructure/docker/node-service/Dockerfile \
	    --build-arg APP=@growthpilot/$$service -t growthpilot/$$service:local . ; \
	done
	docker build -f infrastructure/docker/web/Dockerfile -t growthpilot/web:local .
	docker build -t growthpilot/proxy:local infrastructure/docker/proxy

# A local trial of docker-compose.prod.yml. Its project, volumes and secrets are
# separate from the development environment. Nothing is deployed.
.PHONY: prod-up
prod-up: ## Start the production stack locally (run `make images` first): https://localhost:8443
	./scripts/prod-secrets.sh
	$(COMPOSE_PROD) up -d --wait

.PHONY: prod-down
prod-down: ## Stop the local production stack (KEEPS volumes / data)
	$(COMPOSE_PROD) down --remove-orphans

.PHONY: prod-smoke
prod-smoke: ## Start a throwaway production stack, check it from outside and inside, remove it
	./scripts/prod-smoke.sh

# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------
.PHONY: config
config: ## Validate Compose files (dev + test)
	$(COMPOSE) config --quiet && echo "docker-compose.yml: valid"
	$(COMPOSE_TEST) config --quiet && echo "docker-compose.test.yml: valid"
	$(COMPOSE_PROD) config --quiet && echo "docker-compose.prod.yml: valid"

COMPOSE_LINT = $(COMPOSE) --profile tools run --rm -T toolbox node tests/compose/lint.ts

.PHONY: compose-lint
compose-lint: ## Check the Compose files against the container hardening rules
	@set -e; mkdir -p .compose-lint; \
	$(COMPOSE) --profile tools --profile observability config --format json > .compose-lint/dev.json; \
	$(COMPOSE_TEST) --profile runner --profile e2e --profile chaos config --format json > .compose-lint/test.json; \
	$(COMPOSE_PROD) config --format json > .compose-lint/prod.json; \
	$(COMPOSE_LINT) local docker-compose.yml < .compose-lint/dev.json; \
	$(COMPOSE_LINT) local docker-compose.test.yml < .compose-lint/test.json; \
	$(COMPOSE_LINT) production docker-compose.prod.yml < .compose-lint/prod.json

.PHONY: test-infra-up
test-infra-up: ## Start the isolated test infrastructure (tmpfs, no host ports)
	$(COMPOSE_TEST) up -d --wait

.PHONY: test-infra-down
test-infra-down: ## Stop the isolated test infrastructure (data is ephemeral)
	$(COMPOSE_TEST) down --remove-orphans

# ---------------------------------------------------------------------------
# DESTRUCTIVE
# ---------------------------------------------------------------------------
.PHONY: clean
clean: ## DESTRUCTIVE: remove containers AND volumes (deletes local DB + Redis data). Asks first.
	@printf "This DELETES all local GrowthPilot data (postgres-data, redis-data volumes). Type 'delete' to continue: "; \
	read ans; \
	if [ "$$ans" = "delete" ]; then \
		$(COMPOSE) --profile observability down --volumes --remove-orphans && $(COMPOSE_TEST) down --volumes --remove-orphans; \
	else \
		echo "Aborted. Nothing was deleted."; \
	fi
