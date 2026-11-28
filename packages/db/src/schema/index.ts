import { pgSchema } from 'drizzle-orm/pg-core';

/** Database helper schema (functions for tenant isolation). */
export const appSchema = pgSchema('app');

export * from './identity.js';
