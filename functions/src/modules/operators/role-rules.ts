/**
 * Pure role-assignment and permission-override rules (docs/adr/0005).
 *  - Only roles in ASSIGNABLE_ROLES[actor] may be assigned (operator admins can never grant
 *    platform roles; managers/agents can assign nothing).
 *  - Platform roles are never assignable through employee callables (auth-createPlatformUser).
 *  - No escalation: a target role may not outrank the actor's role.
 *  - Permission grants must be a subset of the actor's own effective permissions, and
 *    platform-only permissions are never granted to operator roles.
 */
import {
  AppErrorCode,
  canAssignRole,
  isOperatorRole,
  PLATFORM_ONLY_PERMISSIONS,
  Role,
  type BusItClaims,
  type Permission,
} from '@bus-it/shared';
import { AppError } from '../../lib/errors.js';

/** Higher = more privileged. Platform roles outrank all operator roles. */
export const ROLE_RANK: Readonly<Record<Role, number>> = {
  [Role.PLATFORM_SUPER_ADMIN]: 100,
  [Role.PLATFORM_SUPPORT]: 90,
  [Role.OPERATOR_ADMIN]: 50,
  [Role.OPERATOR_MANAGER]: 40,
  [Role.TICKET_AGENT]: 30,
  [Role.PARCEL_AGENT]: 30,
  [Role.DRIVER]: 20,
  [Role.CONDUCTOR]: 20,
  [Role.CUSTOMER]: 0,
};

export function assertCanAssignRole(actor: Role, target: Role): void {
  if (
    !isOperatorRole(target) ||
    !canAssignRole(actor, target) ||
    ROLE_RANK[target] > ROLE_RANK[actor]
  ) {
    throw new AppError(AppErrorCode.ROLE_NOT_ASSIGNABLE, 'Role cannot be assigned by this user', {
      target,
    });
  }
}

/** Managing an existing employee requires the right to assign their current role. */
export const assertCanManageRole = assertCanAssignRole;

/** Claims shape is fixed: operator roles carry operatorId, platform roles do not. */
export function claimsFor(role: Role, operatorId: string | null, cv: number): BusItClaims {
  return operatorId ? { role, operatorId, cv } : { role, cv };
}

/** Strips platform-only permissions; they are never persisted as grants. */
export function sanitiseGrants(grants: readonly Permission[]): Permission[] {
  return [...new Set(grants)].filter((p) => !PLATFORM_ONLY_PERMISSIONS.includes(p));
}

/** Throws PERMISSION_DENIED if the actor tries to grant a permission they do not hold. */
export function assertGrantable(
  actorPermissions: ReadonlySet<Permission>,
  grants: readonly Permission[],
): void {
  const missing = grants.filter((g) => !actorPermissions.has(g));
  if (missing.length > 0) {
    throw new AppError(AppErrorCode.PERMISSION_DENIED, 'Cannot grant permissions you do not hold', {
      permissions: missing,
    });
  }
}
