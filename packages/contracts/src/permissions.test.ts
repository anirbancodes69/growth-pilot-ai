import { describe, expect, it } from 'vitest';

import { ROLES } from './enums.js';
import { ROLE_PERMISSIONS, roleHasPermission, type Permission } from './permissions.js';

// Mirrors the table in docs/SECURITY.md §4: OWNER, ADMIN, OPERATOR, VIEWER.
const matrix: Record<Permission, readonly [boolean, boolean, boolean, boolean]> = {
  'data:read': [true, true, true, true],
  'run:manage': [true, true, true, false],
  'lead:review': [true, true, true, false],
  'pipeline:manage': [true, true, true, false],
  'approval:resolve': [true, true, true, false],
  'approval:resolve_restricted': [true, false, false, false],
  'tenant:update': [true, true, false, false],
  'agent:configure': [true, true, false, false],
  'usage:read': [true, true, false, false],
  'autonomy:elevate': [true, false, false, false],
  'integration:manage': [true, true, false, false],
  'member:manage': [true, true, false, false],
  'tenant:administer': [true, false, false, false],
};

describe('role permission matrix', () => {
  it('covers every permission', () => {
    expect(Object.keys(matrix).sort()).toEqual(Object.keys(ROLE_PERMISSIONS).sort());
  });

  it.each(Object.entries(matrix))('%s', (permission, expected) => {
    expect(ROLES.map((role) => roleHasPermission(role, permission as Permission))).toEqual(
      expected,
    );
  });
});
