import { z } from 'zod';

import { microsSchema, timestampSchema, uuidSchema } from '../common.js';
import { ROLES, TENANT_STATUSES } from '../enums.js';

const tenantName = z.string().trim().min(2).max(100);
export const tenantSlugSchema = z
  .string()
  .min(2)
  .max(63)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const createTenantRequestSchema = z.strictObject({
  name: tenantName,
  /** Derived from the name when omitted. */
  slug: tenantSlugSchema.optional(),
});

export const updateTenantRequestSchema = z
  .strictObject({
    name: tenantName.optional(),
    /** Levels 2 and 3 are not yet available (docs/AUTONOMY_POLICY.md). */
    defaultAutonomyLevel: z.literal(1).optional(),
    monthlyBudgetMicros: microsSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { error: 'Provide at least one field' });

export const tenantResponseSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  status: z.enum(TENANT_STATUSES),
  defaultAutonomyLevel: z.number().int().min(1).max(3),
  monthlyBudgetMicros: microsSchema.nullable(),
  /** The caller's role in this tenant. */
  role: z.enum(ROLES),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const createTenantResponseSchema = z.object({
  tenant: tenantResponseSchema,
  /** The session is replaced when a tenant is created; use this token from now on. */
  csrfToken: z.string(),
});

export type CreateTenantRequest = z.output<typeof createTenantRequestSchema>;
export type UpdateTenantRequest = z.output<typeof updateTenantRequestSchema>;
export type TenantResponse = z.infer<typeof tenantResponseSchema>;
export type CreateTenantResponse = z.infer<typeof createTenantResponseSchema>;
