import { z } from 'zod';

/** RFC 9457 problem details (docs/API_DESIGN.md §1 "Error format"). */
export const PROBLEM_TYPES = {
  VALIDATION_ERROR: { status: 422, title: 'Request validation failed' },
  UNAUTHENTICATED: { status: 401, title: 'Authentication required' },
  FORBIDDEN: { status: 403, title: 'Not allowed' },
  NOT_FOUND: { status: 404, title: 'Not found' },
  CONFLICT: { status: 409, title: 'Conflict' },
  IDEMPOTENCY_MISMATCH: { status: 422, title: 'Idempotency key reused with a different request' },
  RATE_LIMITED: { status: 429, title: 'Too many requests' },
  BUDGET_EXHAUSTED: { status: 402, title: 'Budget exhausted' },
  INTERNAL: { status: 500, title: 'Internal error' },
} as const;

export type ProblemCode = keyof typeof PROBLEM_TYPES;

export const problemTypeUri = (code: ProblemCode): string =>
  `https://growthpilot.dev/problems/${code.toLowerCase().replaceAll('_', '-')}`;

const problemCodes = Object.keys(PROBLEM_TYPES) as [ProblemCode, ...ProblemCode[]];

export const problemDetailsSchema = z.object({
  type: z.url(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  detail: z.string().optional(),
  instance: z.string(),
  code: z.enum(problemCodes),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  traceId: z.string(),
});

export type ProblemDetails = z.infer<typeof problemDetailsSchema>;
