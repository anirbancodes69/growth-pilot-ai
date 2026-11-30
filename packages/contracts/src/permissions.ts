import type { Role } from './enums.js';

/** What each role may do (docs/SECURITY.md §4). The matrix is code, not data. */
export const ROLE_PERMISSIONS = {
  /** View data, runs, executions and the tenant profile. */
  'data:read': ['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER'],
  /** Create, cancel and retry workflow runs and tasks. */
  'run:manage': ['OWNER', 'ADMIN', 'OPERATOR'],
  'lead:review': ['OWNER', 'ADMIN', 'OPERATOR'],
  /** Create campaigns, import prospects and conversations, add suppressions. */
  'pipeline:manage': ['OWNER', 'ADMIN', 'OPERATOR'],
  /** Internal and external-communication approvals. */
  'approval:resolve': ['OWNER', 'ADMIN', 'OPERATOR'],
  /** Financial, contractual and pricing-exception approvals. */
  'approval:resolve_restricted': ['OWNER'],
  /** Tenant profile, budgets and autonomy up to level 1. */
  'tenant:update': ['OWNER', 'ADMIN'],
  'agent:configure': ['OWNER', 'ADMIN'],
  /** Spend and token reports. */
  'usage:read': ['OWNER', 'ADMIN'],
  /** Authorise campaigns (level 2) and enable level 3. */
  'autonomy:elevate': ['OWNER'],
  'integration:manage': ['OWNER', 'ADMIN'],
  /** Administrators may not manage owners (enforced with membership management). */
  'member:manage': ['OWNER', 'ADMIN'],
  /** Delete the tenant or export all its data. */
  'tenant:administer': ['OWNER'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof ROLE_PERMISSIONS;

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return (ROLE_PERMISSIONS[permission] as readonly Role[]).includes(role);
}
