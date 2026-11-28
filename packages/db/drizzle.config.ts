import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit configuration for generating reviewed SQL migrations (ADR-0011).
 * Table definitions are added under src/schema from GP-1.07; until then only
 * hand-written (`generate --custom`) migrations exist.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/*.ts',
  out: './migrations',
});
