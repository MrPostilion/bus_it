import { describe, expect, it } from 'vitest';
import {
  canAssignRole,
  Permission,
  PERMISSION_VALUES,
  resolvePermissions,
  Role,
  ROLE_PERMISSIONS,
  ROLE_VALUES,
} from '../src/roles.js';

describe('roles and permissions', () => {
  it('every role has a permission list containing only known permissions', () => {
    for (const role of ROLE_VALUES) {
      for (const p of ROLE_PERMISSIONS[role]) expect(PERMISSION_VALUES).toContain(p);
    }
  });

  it('applies grants and revokes', () => {
    const perms = resolvePermissions(Role.TICKET_AGENT, {
      grants: [Permission.REPORT_READ],
      revokes: [Permission.TICKET_REPRINT],
    });
    expect(perms.has(Permission.REPORT_READ)).toBe(true);
    expect(perms.has(Permission.TICKET_REPRINT)).toBe(false);
  });

  it('never grants platform-only permissions to operator roles', () => {
    const perms = resolvePermissions(Role.OPERATOR_ADMIN, {
      grants: [Permission.OPERATOR_APPROVE],
    });
    expect(perms.has(Permission.OPERATOR_APPROVE)).toBe(false);
  });

  it('customers cannot sell at the counter or scan', () => {
    const perms = resolvePermissions(Role.CUSTOMER);
    expect(perms.has(Permission.BOOKING_CREATE_COUNTER)).toBe(false);
    expect(perms.has(Permission.BOARDING_SCAN)).toBe(false);
  });

  it('restricts role assignment', () => {
    expect(canAssignRole(Role.OPERATOR_ADMIN, Role.TICKET_AGENT)).toBe(true);
    expect(canAssignRole(Role.OPERATOR_ADMIN, Role.PLATFORM_SUPER_ADMIN)).toBe(false);
    expect(canAssignRole(Role.OPERATOR_MANAGER, Role.TICKET_AGENT)).toBe(false);
  });
});
