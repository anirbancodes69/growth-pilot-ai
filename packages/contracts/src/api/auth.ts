import { z } from 'zod';

import { uuidSchema } from '../common.js';
import { ROLES } from '../enums.js';

/** Surrounding spaces and letter case never distinguish accounts. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const PASSWORD_MIN_LENGTH = 12;
/** Upper bound keeps password hashing cost predictable. */
export const PASSWORD_MAX_LENGTH = 128;

export const registerRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

export const registerResponseSchema = z.object({ userId: uuidSchema, email: z.email() });

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  // No minimum beyond "present": sign-in must not describe the password policy.
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const sessionResponseSchema = z.object({
  user: z.object({ id: uuidSchema, email: z.email() }),
  memberships: z.array(
    z.object({ tenantId: uuidSchema, tenantName: z.string(), role: z.enum(ROLES) }),
  ),
  activeTenantId: uuidSchema.nullable(),
});

export const loginResponseSchema = sessionResponseSchema.extend({
  /** Send as `X-CSRF-Token` on state-changing requests. Also set as the `gp_csrf` cookie (`__Host-gp_csrf` over HTTPS). */
  csrfToken: z.string(),
});

export type RegisterRequest = z.output<typeof registerRequestSchema>;
export type RegisterResponse = z.infer<typeof registerResponseSchema>;
export type LoginRequest = z.output<typeof loginRequestSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type LoginResponse = z.infer<typeof loginResponseSchema>;
