# GrowthPilot AI — Agent Memory Architecture

**Doc version:** 0.1.1 · **Last reviewed:** 2026-11-30 · **Status:** DOCUMENTED, except the retention noted in §4 · **Authoritative for:** memory categories, storage, retrieval, retention, access

Related: [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) · [DATABASE_DESIGN.md](DATABASE_DESIGN.md) · [SECURITY.md](SECURITY.md) · [ADR-0004](decisions/0004-postgresql-system-of-record.md)

## 1. Principles

1. **PostgreSQL structured tables are the source of truth** for business facts. Memory never
   overrides a structured record; if they disagree, the record wins and the memory is invalidated.
2. **pgvector only where semantic retrieval adds value** (tenant knowledge documents, persistent agent
   lessons, interaction search). Vectors are an index over rows, never the only copy.
3. **All memory is tenant-scoped** (RLS) except curated platform knowledge, which contains no tenant data.
4. **Memory is data, not instructions.** Retrieved memory is inserted into prompts inside data
   blocks with provenance, exactly like external content.
5. **Writes are mediated** by the Memory Service, which enforces the agent's `memory.write` policy,
   validates shape, records provenance and applies retention.

## 2. Categories

| # | Category | Ownership | Storage | Retrieval | Retention (default) | Update policy | Access control |
|---|---|---|---|---|---|---|---|
| 1 | **Task memory** | The task | `tasks.input`, `tasks.output`, `agent_executions.result` | By task ID | Life of task + 365 days (outputs); see §4 | Written by Task Service at creation/completion only | Same tenant; the executing agent; operators |
| 2 | **Agent working memory** | One execution | In-process context window; checkpointed as `execution_steps` | Rebuilt from steps on resume | Steps: 90 days, then summarised/purged | Append-only during execution | The execution only; operators (read) |
| 3 | **Persistent agent memory** | Agent × tenant | `agent_memories` (+ optional `embedding vector`) | Filter by agent/kind/tags, then semantic top-k | Until superseded/expired (`expires_at`); reviewed quarterly | Agent proposes via `memory.write`; strategy-level kinds (`lesson`, `strategy`) require operator approval (controlled feedback loop) | Owning agent (r/w per policy); other agents only if listed in their `memory.read`; operators |
| 4 | **Shared business knowledge** | Platform | `platform_knowledge` (curated, versioned; e.g. industry taxonomy, service catalogue templates, audit heuristics) | Key lookup / semantic | Versioned indefinitely | Platform admins via migrations/seed — never agents | Read-only to all agents; contains **no** tenant data |
| 5 | **Tenant knowledge** | Tenant | `knowledge_documents` + `knowledge_chunks (embedding)` — services, case studies, ICP, pricing guidelines, tone | Hybrid: metadata filter + vector similarity + keyword | Until tenant deletes | Operators upload/edit; agents read only | Tenant users; agents per `memory.read` |
| 6 | **Campaign memory** | Campaign | `campaigns` (strategy, rules, learnings jsonb), `campaign_leads`, `messages` | By campaign ID | Campaign life + 2 years (aggregates kept longer, anonymised) | Outreach/Growth Analyst write learnings; operator edits | Tenant; Outreach, Engagement, Growth Analyst |
| 7 | **Execution history** | Platform (per tenant) | `agent_executions`, `execution_steps`, `tool_calls`, `policy_decisions`, `usage_records`, `audit_logs` | By task/run/correlation ID; time range | Executions/usage: 2 years; steps: 90 days; audit logs: 7 years (periods to be confirmed: OD-013) | Append-only; never edited | Tenant operators; platform admins (audited); Growth Analyst (aggregates) |
| 8 | **Customer interaction history** | Tenant | `conversations`, `messages`, `activities` (+ optional embeddings for search) | By contact/company/lead; semantic search in Phase 5 | Until tenant deletes or data-subject erasure; inactive contacts reviewed at 24 months | Written by Engagement/Outreach tools and integrations; PII-minimised | Tenant; Engagement, Outreach, Proposal |

## 3. Retrieval pipeline (for categories 3, 5, 8)

```
query → metadata filters (tenant via RLS, agent, kind, recency) → candidate set
      → vector similarity (HNSW, cosine) top-k=20 + keyword (tsvector) top-k=20
      → merge (reciprocal rank fusion) → top-n=5..8 → inject as <memory id source date> data blocks
```

- Embeddings: model is a configuration choice (OD-012 — provider not yet selected; Anthropic does not
  provide an embeddings endpoint, so this is a separate provider decision). Column dimension is fixed
  per embedding model; a model change requires re-embedding via a migration job.
- pgvector index: HNSW on `embedding vector_cosine_ops`, created only once a table has meaningful
  volume. Until embeddings exist, retrieval uses metadata + full-text search only — the MVP does
  **not** depend on vectors.

## 4. Retention & deletion

- Retention jobs run in the scheduler (hourly). **As built (GP-1.18):** execution steps of succeeded
  or cancelled tasks (`EXECUTION_STEP_RETENTION_DAYS`, default 90, minimum 30; purged, not
  summarised), expired idempotency keys and dead sessions. Other periods await OD-013; per-tenant
  overrides toward *shorter* retention arrive in Phase 6.
- **Pipeline records (GP-2.17) have no retention period and no deletion path** short of deleting the
  tenant. Only synthetic data is allowed until OD-013 is decided.
- Data-subject erasure: deleting a contact cascades to messages/interaction rows, nulls PII in
  evidence excerpts referencing them, and deletes their memory/embedding rows; audit logs keep the
  action with the subject pseudonymised.
- Tenant deletion: hard delete of all tenant rows after a 30-day grace period; backups age out per
  backup retention ([DEPLOYMENT.md](DEPLOYMENT.md) §6).

## 5. Phase delivery

| Phase | Memory capability |
|---|---|
| 1 | Task memory, working memory (steps), execution history |
| 2 | Persistent agent memory (structured, no vectors), tenant knowledge as structured settings (services, ICP) |
| 3 | Campaign memory, customer interaction history |
| 5 | Embeddings + semantic retrieval, controlled feedback loops from Growth Analyst |
