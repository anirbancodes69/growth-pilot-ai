# ADR-0004: PostgreSQL as system of record, pgvector in the same database

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Business records must be deterministic and structured (principle 5); execution state must be
durable (principle 10); some memory benefits from semantic retrieval.

## Decision
PostgreSQL 17 is the single system of record for business data, execution state, events (outbox),
audit logs and usage. Semantic memory uses the **pgvector** extension in the same database, only for
data that benefits from similarity search (tenant knowledge, persistent agent lessons, interaction search).
Vectors are indexes over rows; they are never the only copy of a fact. Local image:
`pgvector/pgvector:0.8.1-pg17` (verified). Production: Amazon RDS for PostgreSQL with pgvector (verify version support at deploy).

## Alternatives considered
- Dedicated vector DB (Pinecone, Qdrant, Weaviate): another system to secure, sync and pay for; no
  scale need; breaks transactional consistency with RLS-protected rows.
- Document DB: weaker relational integrity for CRM/execution graphs.

## Consequences
+ Transactions across business writes, events and memory; RLS applies to vectors too.
− Vector search performance bounded by Postgres; acceptable at expected volumes (revisit at millions of chunks per tenant).
