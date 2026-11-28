-- Runs once, on first initialisation of an empty data volume (docker-entrypoint-initdb.d).
-- Application schema is NOT created here; it is owned by versioned migrations
-- (Phase 1, task GP-1.06). Migrations also run CREATE EXTENSION IF NOT EXISTS,
-- so this file only makes a fresh local database immediately usable.

CREATE EXTENSION IF NOT EXISTS vector;    -- pgvector: semantic memory (docs/AGENT_MEMORY.md)
CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_bytes / digest helpers
CREATE EXTENSION IF NOT EXISTS citext;    -- case-insensitive emails and domains
