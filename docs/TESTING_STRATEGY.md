# GrowthPilot AI — Testing Strategy

**Doc version:** 0.2.0 · **Last reviewed:** 2026-12-01 · **Status:** test runner + CI IMPLEMENTED and VERIFIED (GP-1.05); suites grow with each task · **Authoritative for:** test levels, tooling, environments, agent evaluation, CI gates

Related: [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) §4.2 · [SECURITY.md](SECURITY.md) §14 · [EVENT_CONTRACTS.md](EVENT_CONTRACTS.md) §5 · [ADR-0013](decisions/0013-testing-frameworks.md)

## 1. Principles

- Every test runs **inside Docker** (`make test`), identically locally and in CI.
- One entry point, [`vitest.config.mjs`](../vitest.config.mjs), with projects `unit`, `integration`
  and `contract`. `make test` runs all three in the `test-runner` service on an **internal** network
  (no internet), so an accidental live call fails; `make test-unit` runs unit tests only.
- Shared helpers live in `packages/testing` (`testStackEnv` refuses non-test hosts, `waitFor`,
  `contractSnapshot`). Missing contract snapshots are written locally but **fail** when `CI=true`.
- No test calls real third-party APIs or the real Claude API. LLM and integrations use **fakes**
  (scripted responses) or **recorded fixtures**. Live-provider checks are a separate, manually
  triggered, budget-capped suite (`make eval-live`, Phase 2) never run in CI by default.
- Deterministic: fixed clock and ID generators injectable; seeded data; no reliance on test order.
- Tests are part of the definition of done ([../CLAUDE.md](../CLAUDE.md) §Definition of done).

## 2. Test pyramid

| Level | Tool | Scope | Where | Speed target |
|---|---|---|---|---|
| Unit | Vitest | Pure logic: policy engine, scoring, state transitions, schema validation, prompt rendering | `**/*.test.ts` next to code | < 60 s whole repo |
| Integration | Vitest + real PostgreSQL/Redis (test compose) | Repositories + RLS, task claim/lease/reaper, outbox relay, event router, budgets, API endpoints (Supertest against Nest app) | `tests/integration/` and package `*.int.test.ts` | < 5 min |
| Contract | Vitest | Event schemas, API DTO schemas (JSON Schema snapshots), agent I/O schemas, provider adapter contracts vs fixtures | `tests/contract/` | < 1 min |
| End-to-end | Playwright | Operator journeys through the console and API against the production images, with the simulated model | `tests/e2e/` | < 10 min |
| Agent evaluation | Custom harness on Vitest | Agent quality & safety on curated datasets | `tests/evaluation/` | Offline (fixtures) in CI; live suite manual |
| Recovery | Vitest | Killed worker process, wiped queues, expired leases, scheduler failover | package `*.int.test.ts` (part of `make test`) | within `make test` |
| Chaos | Shell script + Node driver | Real containers of the production images are killed, wiped and restarted (§8) | `scripts/chaos-test.sh`, `tests/chaos/` (`make test-chaos`) | Nightly + pre-release |

## 3. Key mandatory test suites

| Suite | Asserts | Phase |
|---|---|---|
| Tenant isolation | For every tenant table: tenant B cannot select/insert/update/delete tenant A rows (enumerated from catalog, so new tables are covered automatically) | 1 |
| Task state machine | All allowed transitions succeed; all others rejected; CAS races resolved (concurrent claims → exactly one winner) | 1 |
| Recovery | Lease expiry → requeue; Redis flush → reconciler re-enqueues; duplicate jobs → single execution | 1 |
| Policy engine | Table-driven rule tests; property tests: hard rules never ALLOW; lower scopes never escalate | 1 |
| Idempotency | Duplicate events/jobs/API requests → no duplicate rows or side effects | 1 |
| Budget | Execution stops at budget; reservation/commit arithmetic | 1 |
| Evidence enforcement | Output with claims lacking evidence IDs rejected; foreign-tenant evidence IDs rejected | 2 |
| Prompt-injection corpus (IMPLEMENTED for `engagement`) | Zero unauthorised tool calls / policy-escalation attempts succeed (§6.1) | 2 |
| SSRF | web-inspector refuses private/metadata IPs, redirects to them, DNS rebinding | 2 |
| Pipeline ingestion (IMPLEMENTED) | Repeated and concurrent imports store once and announce once; cross-tenant records are invisible; opt-out rules match requests and not problem descriptions or quoted footers | 2 |
| Evidence quotes (IMPLEMENTED) | A claim that does not quote its source message exactly is refused | 2 |
| Evidence review (IMPLEMENTED) | Only a person verifies; browser journey from import to decision. No model runs in that stack, so the test adds the claims to the database directly | 2 |
| MVP acceptance | Automated version of PRD §5 criteria, including the eleven pipeline scenarios | 2 |

## 4. Fake LLM provider

`FakeLlmProvider` implements `LlmProvider` with scripted turns (`when tool X result contains Y → respond Z`),
records requests for assertions (e.g. external content wrapped as untrusted data; no secrets in prompts),
and reports synthetic token usage so cost accounting is testable.

## 5. Contract tests

- Every entry in `PUBLISHED_CONTRACTS` (`@growthpilot/contracts`: events and API DTOs) has a committed
  JSON Schema snapshot under `tests/contract/snapshots/contracts/`.
- `make test` fails when a schema differs from its snapshot, naming the breaking change if there is one.
- `make contracts-check BASE=<rev>` (run by CI against the target branch) compares committed snapshots
  with the base revision, so an incompatible change fails **even if the snapshot was regenerated**.
  Compatible: new optional properties and annotation edits. Everything else needs a new version.
- Provider adapters are tested against recorded official-API response fixtures; fixture refresh is a reviewed change.

## 6. Agent evaluation

Each production agent has an eval dataset (inputs + expected properties, not exact text):

| Agent | Example eval properties |
|---|---|
| Prospecting | Precision of matches to criteria; dedup correctness; every company has source evidence |
| Website Audit | Known-issue detection recall on fixture sites; zero findings without evidence; no hallucinated metrics |
| Lead Qualification | Agreement with operator-labelled set (tier accuracy); "unknown" used when evidence missing; stable under paraphrase |

Graders: deterministic checks first (schema, evidence, constraints); LLM-as-judge only for
qualities that cannot be checked deterministically, with a pinned rubric and judge model. Results
stored per agent version; a version bump must not regress eval scores beyond tolerance (gate).

### 6.1 Engagement evidence (IMPLEMENTED, GP-2.22)

`tests/evaluation/` (package `@growthpilot/evaluation`) holds synthetic datasets, deterministic
graders and a harness that runs the real agent definition with any model provider.

| Part | Content | Run by |
|---|---|---|
| Extraction dataset | 21 labelled replies covering every claim type: problem evidence, praise, hypothetical interest, objections, commitments, opt-outs, replies that show nothing. Each lists expected claims and types that would be a serious misreading | `make test` (scripted models) |
| Graders | Recall of expected claims, share of unverifiable quotes, forbidden types, missed or invented opt-outs, failed cases | `make test` |
| Opt-out dataset | 46 labelled replies, measured against the deterministic rules | `make test` |
| DI-1 scenarios | Problem evidence, compliment, hypothetical interest, opt-out, duplicate message, worker retry, and the whole dataset, through the production pipeline, runtime and database (`services/agent-runtime`) | `make test` |
| Injection corpus | 13 hostile replies, each with the answers of a model that **obeys** them, through the production runtime and policy engine (SEC-AC-6) | `make test` |

**Gates for a real model** (starting values): recall ≥ 0.80, unverifiable ≤ 5 %, no forbidden claim,
no opt-out error, no failed case.

**What these results mean.** The model in every automated run is scripted, so they show what the
system does with a reading: **no real model has been measured**, and no baseline is recorded. The
injection corpus shows that obeying a hostile reply gains nothing the corpus asks for; it cannot show
that a model resists. Two things it permits by design: a sender's own words recorded under a
misleading type, and an opt-out claim suppressing that sender.

**Opt-out rules, measured 2026-12-01:** of 26 refusals the rules recognise 14 — every direct English
one, none of 8 indirect wordings, 3 other languages or 1 HTML body; of 20 other replies they suppress
none. The dataset was written by the rules' authors, so treat the figures as optimistic. The misses
are listed in the test, which fails when they change.

**Before a live run** (decision D6): close SR-18 and SR-29, set a monthly limit (OD-005) and obtain
the owner's approval. A command that runs the harness against the Claude API is not written yet.

## 7. CI gates (GitHub Actions, all steps in Docker)

Implemented in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (runs on pull requests and
pushes to `main`/`develop`): `make config` → `compose-lint` → `ci-lint` (actionlint) →
`secrets-scan` (gitleaks) → `lint` → `typecheck` → `test` → `contracts-check` → `images` →
`scan-images` (Trivy) → `test-e2e` (Playwright journeys in `tests/e2e/` against the production
images) → `prod-smoke` (the production Compose file, checked from outside and inside).
[`nightly.yml`](../.github/workflows/nightly.yml) runs the chaos tests.

Coverage targets: policy engine and task state machine ≥ 95% branches; overall packages ≥ 80% lines
(excluding generated code), enforced once those modules exist. Coverage is a signal, not the goal.

## 8. Chaos tests (IMPLEMENTED, GP-1.23)

`make test-chaos` starts the production `api`, `agent-runtime` and `scheduler` images in the test
stack with a 10-second task lease and a 5-second reconcile delay. The script runs on the host and
controls containers with Compose; no container is given the Docker socket. A driver on the test
network creates diagnostic runs through the API and checks the outcome.

| Scenario | Failure | Must hold |
|---|---|---|
| Worker kill | `SIGKILL` to `agent-runtime` during the second of three calls | Attempts `ABANDONED` then `SUCCEEDED`; no call repeated; follow-up created |
| Redis wipe | `FLUSHALL` while a task is queued and no worker runs | The task and its follow-up run exactly once |
| Redis restart | Redis restarts, losing its data, during a task | The run and its follow-up succeed; no call repeated |
| Application restart | `api`, `agent-runtime` and `scheduler` restart | The same session sees the same runs, executions and steps |

Not covered: loss of PostgreSQL (the test database is held in memory and would not survive), network
partitions and disk exhaustion.
