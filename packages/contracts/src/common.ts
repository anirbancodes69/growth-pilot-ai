import { z } from 'zod';

import { ENTITY_TYPES } from './enums.js';

export const uuidSchema = z.uuid();
/** ISO-8601 UTC timestamp, e.g. 2026-11-29T10:00:00.000Z */
export const timestampSchema = z.iso.datetime();
/** Integer micro-units carried as a decimal string so no precision is lost in JSON. */
export const microsSchema = z.string().regex(/^(0|[1-9]\d{0,17})$/);
export const agentKeySchema = z.string().regex(/^[a-z][a-z0-9_]{1,63}$/);

/** Marks a vocabulary that may gain values within a contract version (ADR-0022). */
const GROWABLE = { 'x-growable': true } as const;

export const entityRefSchema = z.object({
  type: z.enum(ENTITY_TYPES).meta(GROWABLE),
  id: uuidSchema,
});
