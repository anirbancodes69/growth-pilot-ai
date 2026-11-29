/** Database roles (docs/DATABASE_DESIGN.md §2). Referenced by SQL migrations. */
export const DATABASE_ROLES = {
  /** Owns the schema and runs migrations. */
  owner: 'growthpilot_owner',
  /** Used by the API. Data access only, subject to RLS. */
  app: 'growthpilot_app',
  /** Used by agent-runtime and scheduler: only what running tasks needs. */
  worker: 'growthpilot_worker',
  /** Read-only analytics and support access, subject to RLS. */
  readonly: 'growthpilot_readonly',
} as const;
