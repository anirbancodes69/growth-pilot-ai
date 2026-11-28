import { pgSchema } from 'drizzle-orm/pg-core';

/**
 * Database helper schema (functions for tenant isolation). Tables are added to
 * this directory from GP-1.07 (docs/DATABASE_DESIGN.md §4).
 */
export const appSchema = pgSchema('app');
