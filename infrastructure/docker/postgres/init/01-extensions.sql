-- Runs once, on first initialisation of an empty data volume (docker-entrypoint-initdb.d).
-- Roles and schema are NOT created here: the `migrate` job owns them
-- (packages/db). Its bootstrap step also runs CREATE EXTENSION IF NOT EXISTS,
-- so this file only makes a fresh local database immediately usable.

CREATE EXTENSION IF NOT EXISTS vector;    -- pgvector: semantic memory (docs/AGENT_MEMORY.md)
CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_bytes / digest helpers
CREATE EXTENSION IF NOT EXISTS citext;    -- case-insensitive emails and domains
